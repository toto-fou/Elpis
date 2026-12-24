// SPDX-License-Identifier: MIT
/** apps/core/src/secrets/routes.ts — coffre « Secrets » : routes du compte (`/api/secrets*`, main), secrets attachés à une conversation (`/api/chats/:chat_id/secrets`), secrets d'instance de la console (`/api/admin/secrets*`, admin), résolution, recherche sans valeur, déclencheur d'une session sécurisée et reprise des anciens identifiants AX pour l'hôte d'outils (`/api/internal/secrets/*`, jeton de service et enveloppe signée) ; une valeur ne sort que vers l'hôte d'outils. */
import {
  schemaCorpsCreationSecret,
  schemaCorpsDeclencheurSecret,
  schemaCorpsImportAx,
  schemaCorpsMajSecret,
  schemaCorpsResolutionSecret,
  schemaCorpsRotationSecret,
  schemaCorpsSecretsApplicables,
  schemaCorpsSecretsChat,
} from "@elpis/contracts";
import { HttpError } from "@elpis/common";
import type { Identity } from "@elpis/security";
import type { Base } from "@elpis/db";
import { readJsonBody, parseParams, textParam } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { ZodType } from "zod";

import { ipDeRequete } from "../audit-log/auditer";
import type { DefinitionRoute, Famille, Traitement } from "../routes";
import {
  conversationRacine,
  detacherSurDeclencheur,
  remplacerSecretsAttaches,
  secretsAttaches,
} from "./attache";
import { ErreurSecret, refusDeCle } from "./erreurs";
import { importerLignesAx } from "./import-ax";
import {
  creerSecret,
  listerSecrets,
  modifierSecret,
  rotation,
  supprimerSecret,
  verifierSecret,
} from "./stockage";
import type { Acteur, Proprietaire } from "./stockage";
import { isReservedAuthName } from "./scope";
import { readSecretForUse, applicableSecrets } from "./usage";
import type { UsageContext } from "./usage";
import { requestAccountId } from "../accounts/routes";
import { signedAccount } from "../relay/http-routes";
import type { InternalDeps } from "../relay/http-routes";
import type { CoreModule } from "../core-module";

interface DependancesSecrets {
  readonly base: Base;
  readonly auth: InternalDeps["auth"];
}

/** Body parsed by the contract; an absent or unreadable body is "Invalid JSON body.", a refusal names the field and never a received value. */
function corpsValide<T>(req: FastifyRequest, schema: ZodType<T>): T {
  let body: ReturnType<typeof readJsonBody>;
  try {
    body = readJsonBody(req);
  } catch (e) {
    if (e instanceof HttpError) throw new ErreurSecret(400, "secret_request_invalid", "Invalid JSON body.");
    throw e;
  }
  if (!body.present) throw new ErreurSecret(400, "secret_request_invalid", "Invalid JSON body.");
  const r = schema.safeParse(body.value);
  if (r.success) return r.data;
  const champ = r.error.issues[0]?.path.map(String).join(".") ?? "";
  throw new ErreurSecret(
    400,
    "secret_request_invalid",
    champ ? `Invalid request: field '${champ}' is incorrect.` : "Invalid request.",
  );
}

/** Identifiant du chemin ; une forme invalide ressemble à un secret inconnu. */
function idSecret(req: FastifyRequest): number {
  const { secret_id } = parseParams(req, { path: { secret_id: textParam() } }).path;
  const id = /^[1-9]\d{0,15}$/u.test(secret_id) ? Number(secret_id) : 0;
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new ErreurSecret(404, "secret_unknown", "Secret not found.");
  return id;
}

/** Acteur journalisé d'une requête : compte de la session et adresse du client. */
export function acteurDe(req: FastifyRequest): Acteur {
  return {
    userId: req.utilisateur?.id ?? null,
    username: req.utilisateur?.username ?? null,
    ip: ipDeRequete(req),
  };
}

/** Refus du coffre rendus `{detail, code}` avec leur statut ; le reste remonte. */
function avecErreurs(traiter: Traitement): Traitement {
  return async (req: FastifyRequest, rep: FastifyReply) => {
    try {
      return await traiter(req, rep);
    } catch (e) {
      const r = refusDeCle(e);
      if (r === null || rep.sent) throw e;
      return rep.code(r.statut).send({ detail: r.message, code: r.code });
    }
  };
}

function route(
  methode: DefinitionRoute["methode"],
  chemin: string,
  acces: "session" | "admin" | "service",
  traiter: Traitement,
): DefinitionRoute {
  return {
    methode,
    chemin,
    processus: acces === "admin" ? ["admin"] : ["main"],
    acces,
    traiter: avecErreurs(traiter),
  };
}

/** Routes d'un propriétaire : le compte de la session, ou l'instance (`null`) pour la console. */
function routesProprietaire(
  base: Base,
  prefixe: string,
  acces: "session" | "admin",
  proprietaire: (req: FastifyRequest) => Proprietaire,
): DefinitionRoute[] {
  return [
    route("GET", prefixe, acces, async (req) => ({
      secrets: (await listerSecrets(base, proprietaire(req))).filter(
        (s) => !(s.owner === "instance" && isReservedAuthName(s.name)),
      ),
    })),
    route("POST", `${prefixe}/:secret_id/rotate`, acces, async (req) => {
      const p = proprietaire(req);
      const { value } = corpsValide(req, schemaCorpsRotationSecret);
      return {
        secret: await rotation(base, p, idSecret(req), value, acteurDe(req), { refuserGeres: true }),
      };
    }),
    route("DELETE", `${prefixe}/:secret_id`, acces, async (req) => {
      await supprimerSecret(base, proprietaire(req), idSecret(req), acteurDe(req), { refuserGeres: true });
      return { ok: true };
    }),
  ];
}

/** Conversation d'un appel d'outil : celle de l'enveloppe signée seulement (sans elle, aucune ; le coffre refuse) ; un `chat_id` du corps doit lui être égal. */
function conversation(signee: string, corps: string | null | undefined): string | null {
  if (corps && corps !== signee)
    throw new ErreurSecret(400, "secret_request_invalid", "chat_id does not match the signed identity.");
  return signee || null;
}

/** Contexte d'un appel de l'hôte d'outils : compte et conversation signés, attachement exigé ; sous-agent par l'enveloppe (le coffre le tire aussi de la conversation `racine#task-…`, et le run de routine de sa clé). */
function contexteHote(
  uid: number,
  username: string,
  identite: Identity,
  chatCorps?: string | null,
  run?: string | null,
): UsageContext {
  return {
    proprietaire: uid,
    acteur: { userId: uid, username, ip: null },
    exigeAttachement: true,
    chatId: conversation(identite.chat_id, chatCorps),
    run: run ?? null,
    sousAgent: identite.subagent !== undefined && identite.subagent !== null,
  };
}

/** Conversation du chemin ; une forme vide ou d'un sous-agent ressemble à une conversation inconnue. */
function chatDuChemin(req: FastifyRequest): string {
  const id = parseParams(req, { path: { chat_id: textParam() } }).path.chat_id;
  if (!id || id.length > 200 || conversationRacine(id) !== id) throw new HttpError(404, "chat not found");
  return id;
}

export function creerFamilleSecrets(dep: DependancesSecrets): Famille {
  const base = dep.base;
  return {
    nom: "secrets",
    routes: [
      ...routesProprietaire(base, "/api/secrets", "session", requestAccountId),
      route("POST", "/api/secrets", "session", async (req) => {
        const uid = requestAccountId(req);
        const corps = corpsValide(req, schemaCorpsCreationSecret);
        return { secret: await creerSecret(base, uid, corps, acteurDe(req)) };
      }),
      route("PUT", "/api/secrets/:secret_id", "session", async (req) => {
        const uid = requestAccountId(req);
        const corps = corpsValide(req, schemaCorpsMajSecret);
        return {
          secret: await modifierSecret(base, uid, idSecret(req), corps, acteurDe(req), {
            refuserGeres: true,
          }),
        };
      }),
      route("POST", "/api/secrets/:secret_id/verify", "session", async (req) => {
        const uid = requestAccountId(req);
        return { secret: await verifierSecret(base, uid, idSecret(req), acteurDe(req)) };
      }),
      route("GET", "/api/chats/:chat_id/secrets", "session", async (req) => {
        const secrets = await secretsAttaches(base, requestAccountId(req), chatDuChemin(req));
        if (secrets === null) throw new HttpError(404, "chat not found");
        return { secrets };
      }),
      route("PUT", "/api/chats/:chat_id/secrets", "session", async (req) => {
        const uid = requestAccountId(req);
        const chatId = chatDuChemin(req);
        const { ids } = corpsValide(req, schemaCorpsSecretsChat);
        const secrets = await remplacerSecretsAttaches(base, uid, chatId, ids, acteurDe(req), {
          strict: true,
        });
        if (secrets === null) throw new HttpError(404, "chat not found");
        return { secrets };
      }),
      ...routesProprietaire(base, "/api/admin/secrets", "admin", () => null),
      route("POST", "/api/internal/secrets/resolve", "service", async (req, rep) => {
        const { uid, username, identity } = await signedAccount(dep, req);
        const corps = corpsValide(req, schemaCorpsResolutionSecret);
        const r = await readSecretForUse(
          base,
          { usage: corps.usage, cible: corps.origin, nom: corps.name ?? null },
          contexteHote(uid, username, identity, corps.chat_id, corps.run),
        );
        rep.header("cache-control", "no-store");
        return { name: r.name, username: r.username, secret: r.secret, tls: r.tls, version: r.version };
      }),
      route("POST", "/api/internal/secrets/match", "service", async (req) => {
        const { uid, username, identity } = await signedAccount(dep, req);
        const corps = corpsValide(req, schemaCorpsSecretsApplicables);
        const nom = corps.name?.trim() || null;
        return {
          secrets: await applicableSecrets(base, corps.origin, nom, contexteHote(uid, username, identity)),
        };
      }),
      route("POST", "/api/internal/secrets/tripwire", "service", async (req) => {
        const { uid, username, identity } = await signedAccount(dep, req);
        const { name } = corpsValide(req, schemaCorpsDeclencheurSecret);
        const detached = await detacherSurDeclencheur(base, uid, identity, name.trim(), {
          userId: uid,
          username,
          ip: null,
        });
        return { ok: true, detached };
      }),
      route("POST", "/api/internal/secrets/import-ax", "service", async (req) => {
        const { uid, username } = await signedAccount(dep, req);
        const { rows } = corpsValide(req, schemaCorpsImportAx);
        const results = await importerLignesAx(
          base,
          uid,
          rows,
          { userId: uid, username, ip: null },
          "toolhost",
        );
        return { ok: true, results };
      }),
    ],
  };
}

export const module: CoreModule = {
  name: "secrets",
  routes: (ctx) => creerFamilleSecrets({ base: ctx.base, auth: ctx.auth }),
};
