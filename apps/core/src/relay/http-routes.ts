// SPDX-License-Identifier: MIT
/** apps/core/src/relay/http-routes.ts — `/api/internal/*` called by the tool host (service token): token introspection, identity; for the account of the signed envelope: the git hosts of its accounts, a git credential read from the vault (or its mere presence), desktop anchors, opening a pull request and a git credential typed in the editor; the sandbox quota and the imported legacy git credentials. */
import {
  compteSuspendu,
  getUser,
  ligneUtilisateur,
  nomCanonique,
  parseStoredSettings,
  readUserSettings,
  resoudreJeton,
} from "@elpis/auth";
import type { DependancesAuth, DependancesJetons, StoredSettings } from "@elpis/auth";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { readRepoUrl } from "@elpis/common/repo-url";
import { ruleCovers } from "@elpis/sandbox/shared";
import { intParam, parseBody, parseParams, premierEntete, textParam } from "@elpis/http";
import { IDENTITY_HEADER, verify } from "@elpis/security";
import type { Identity } from "@elpis/security";
import type { FastifyRequest } from "fastify";

import { ancresDeLaBase, obsKey } from "../bureau";
import {
  isHostRegistered,
  gitCredentialAvailable,
  listConnectorScopes,
  resolveGitCredential,
} from "../git/connectors";
import type { GitContext } from "../git/connectors";
import { openPrForHost } from "../git/pr";
import { gitUser } from "../git/providers";
import type { Http } from "../git/providers";
import { accountGitRule, serverAllowed } from "../git/rule";
import { importLegacyGitCredentials, saveGitCredential } from "../git/resolver";
import type { Journal } from "../journal";
import { ErreurSecret } from "../secrets/erreurs";
import { jetonServiceDuManifeste } from "../identity/service-token";
import { resolveNetworkProfileId } from "./identite";
import {
  anchorRequestSchema,
  introspectRequestSchema,
  legacyCredentialsRequestSchema,
  pullRequestRequestSchema,
  typedCredentialRequestSchema,
} from "./internal-requests-schema";
import type { Famille } from "../routes";
import type { CoreModule } from "../core-module";

export interface DependancesInterne {
  readonly auth: DependancesAuth & DependancesJetons;
  readonly journal: Journal;
  /** JSON client of the forge APIs (default: the one of the Git accounts). */
  readonly http?: Http;
}

/** The only account whose canonical form (folder names and old tool keys) equals `name`, `null` otherwise. */
async function canonicalId(base: DependancesInterne["auth"]["base"], name: string): Promise<number | null> {
  const accounts = await base.all<{ id: number; username: string }>("SELECT id, username FROM users");
  const matches = accounts.filter((c) => nomCanonique(String(c.username ?? "")) === name);
  return matches.length === 1 && matches[0] ? matches[0].id : null;
}

/** Account, effective network profile, full admin only (`is_admin == 1`); `null` when the account is missing or suspended. */
async function identityOf(dep: DependancesInterne, uid: number): Promise<Dict | null> {
  const row = await ligneUtilisateur(dep.auth.base, uid);
  if (!row || compteSuspendu(row) || typeof row.username !== "string") return null;
  let settings: StoredSettings;
  try {
    settings = await readUserSettings(dep.auth.base, uid);
  } catch {
    settings = parseStoredSettings({}).settings;
  }
  const admin = row.is_admin as unknown;
  return {
    user_id: uid,
    username: row.username,
    network_profile_id: resolveNetworkProfileId(settings),
    is_admin: admin === 1 || admin === true || admin === 1n,
  };
}

/** Account of the `X-Elpis-Identity` envelope signed with the service token, re-read from the database: never from the body or the request; the verified envelope follows (conversation, sub-agent). */
export async function compteSigne(
  dep: Pick<DependancesInterne, "auth">,
  req: FastifyRequest,
): Promise<{ uid: number; username: string; identite: Identity }> {
  const ident = verify(premierEntete(req, IDENTITY_HEADER), jetonServiceDuManifeste());
  if (ident === null || ident.user_id <= 0) throw new HttpError(401, "identity envelope missing or invalid");
  const row = await ligneUtilisateur(dep.auth.base, ident.user_id);
  if (!row || compteSuspendu(row) || row.username !== ident.username)
    throw new HttpError(403, "unknown account");
  return { uid: ident.user_id, username: ident.username, identite: ident };
}

/** Conversation of a routine run (`runChatKey`: `routine:<id>:run:<id>`), the run's sub-agents included (`…#task-<id>`); group 1: the run key. */
const ROUTINE_RUN = /^(routine:-?\d+:run:-?\d+)(?:#|$)/u;

/** Git token read for the signed account: vault policy and log by conversation, routine run and sub-agent of the envelope. */
function signedContext(uid: number, username: string, identity: Identity): GitContext {
  const run = ROUTINE_RUN.exec(identity.chat_id)?.[1] ?? null;
  return {
    acteur: { userId: uid, username, ip: null },
    chatId: identity.chat_id || null,
    run,
    sousAgent: identity.subagent !== undefined && identity.subagent !== null,
    routine: run !== null,
  };
}

const B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

/** Strict standard Base64, `null` when malformed. */
function base64Strict(s: string): Buffer | null {
  return B64.test(s) ? Buffer.from(s, "base64") : null;
}

export function creerFamilleInterneToolhost(dep: DependancesInterne): Famille {
  const base = dep.auth.base;
  return {
    nom: "interne-toolhost",
    routes: [
      {
        methode: "POST",
        chemin: "/api/internal/tokens/introspect",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const token = parseBody(req, introspectRequestSchema).token.trim();
          if (!token) throw new HttpError(400, "token requis");
          const d = await resoudreJeton(dep.auth, token);
          if (!d) return { ok: false };
          const ident = await identityOf(dep, d.user_id);
          if (!ident) return { ok: false };
          return { ok: true, ...ident, kind: d.kind, families: [...d.families] };
        },
      },
      {
        methode: "GET",
        chemin: "/api/internal/identity",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const q = parseParams(req, {
            query: { username: textParam().default(""), canonical: textParam().default("") },
          }).query;
          const name = (q.username || "").trim();
          if (!name) throw new HttpError(400, "username requis");
          const row = await getUser(base, name);
          const id = row ? (row.id ?? null) : q.canonical === "1" ? await canonicalId(base, name) : null;
          if (id === null) return { ok: false };
          const ident = await identityOf(dep, id);
          return ident ? { ok: true, ...ident } : { ok: false };
        },
      },
      {
        methode: "GET",
        chemin: "/api/internal/git/credential",
        processus: ["main"],
        acces: "service",
        traiter: async (req, rep) => {
          const { uid, username, identite } = await compteSigne(dep, req);
          const { remote_url } = parseParams(req, { query: { remote_url: textParam().default("") } }).query;
          if (!remote_url) throw new HttpError(400, "remote_url requis");
          let cred: Awaited<ReturnType<typeof resolveGitCredential>> = null;
          try {
            cred = await resolveGitCredential(base, uid, remote_url, signedContext(uid, username, identite));
          } catch (e) {
            const name = e instanceof Error ? e.name : typeof e;
            dep.journal.warn(`[internal] résolution d'identifiant git impossible : ${name}`);
          }
          rep.header("cache-control", "no-store");
          if (!cred) return { ok: true, credential: null };
          return {
            ok: true,
            credential: {
              username: gitUser(cred.provider_type, cred.username),
              token: cred.token,
              host: cred.host,
            },
          };
        },
      },
      {
        methode: "GET",
        chemin: "/api/internal/git/credential/available",
        processus: ["main"],
        acces: "service",
        traiter: async (req, rep) => {
          const { uid, username, identite } = await compteSigne(dep, req);
          const { remote_url } = parseParams(req, { query: { remote_url: textParam().default("") } }).query;
          if (!remote_url) throw new HttpError(400, "remote_url requis");
          let available = false;
          try {
            available = await gitCredentialAvailable(
              base,
              uid,
              remote_url,
              signedContext(uid, username, identite),
            );
          } catch (e) {
            const name = e instanceof Error ? e.name : typeof e;
            dep.journal.warn(`[internal] présence d'identifiant git non vérifiée : ${name}`);
          }
          rep.header("cache-control", "no-store");
          return { ok: true, available };
        },
      },
      {
        methode: "GET",
        chemin: "/api/internal/git/connector-hosts",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid } = await compteSigne(dep, req);
          return { ok: true, scopes: await listConnectorScopes(base, uid) };
        },
      },
      {
        methode: "POST",
        chemin: "/api/internal/git/pr",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid, username, identite } = await compteSigne(dep, req);
          const d = parseBody(req, pullRequestRequestSchema);
          // the Git rule of the profile also bounds PRs: never on a repo the relay would refuse
          if (!ruleCovers(await accountGitRule(base, uid), d.remote_url))
            return {
              ok: true,
              result: {
                outcome: "error",
                message: "git_rule_refused",
                hint: "The repository is not allowed by the Git rule of the sandbox network profile: PR not opened; only the administrator can change the rule.",
              },
            };
          const result = await openPrForHost(base, uid, d, {
            context: signedContext(uid, username, identite),
            report: (e) =>
              dep.journal.warn(
                `[internal] résolution d'identifiant git impossible : ${e instanceof Error ? e.name : typeof e}`,
              ),
          });
          if (result["outcome"] === "error")
            dep.journal.warn(
              `[git] PR non ouverte (user=${uid}) : ${typeof result["message"] === "string" ? result["message"] : ""}`,
            );
          return { ok: true, result };
        },
      },
      {
        methode: "GET",
        chemin: "/api/internal/desktop/anchor",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { username } = await compteSigne(dep, req);
          const q = parseParams(req, {
            query: { target: textParam({ max: 200 }), query: textParam({ min: 1, max: 2000 }) },
          }).query;
          const pinned = await ancresDeLaBase(base).lookupActionAnchor(obsKey(username, q.target), q.query);
          return { ok: true, anchor: pinned };
        },
      },
      {
        methode: "POST",
        chemin: "/api/internal/desktop/anchor",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { username } = await compteSigne(dep, req);
          const a = parseBody(req, anchorRequestSchema);
          await ancresDeLaBase(base).recordActionAnchor(obsKey(username, a.target), a.query, a.auto_id, {
            role: a.role,
            center: a.center,
          });
          return { ok: true };
        },
      },
      {
        methode: "GET",
        chemin: "/api/internal/sandbox/quota",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { user_id } = parseParams(req, { query: { user_id: intParam().default(0) } }).query;
          if (!user_id) throw new HttpError(400, "user_id requis");
          // A database failure is not "no override": the host reads the 500 as an unknown quota.
          return { ok: true, quota_mb: (await readUserSettings(base, user_id)).sandbox_quota_mb };
        },
      },
      {
        methode: "POST",
        chemin: "/api/internal/git/credential",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid, username } = await compteSigne(dep, req);
          const c = parseBody(req, typedCredentialRequestSchema);
          // only the editor clone (origin set by the host, typed by the human) saves: no agent tool receives a token
          if (c.origine !== "editeur")
            return { ok: true, saved: false, connector_id: null, host: "", refus: "editor_only" };
          let id: number | null = null;
          const target = c.target;
          try {
            id = await saveGitCredential(
              base,
              uid,
              target,
              c.username.trim(),
              c.token,
              { userId: uid, username, ip: null },
              { scope: c.scope ?? null, ...(dep.http ? { http: dep.http } : {}) },
            );
          } catch (e) {
            const name = e instanceof ErreurSecret ? e.code : e instanceof Error ? e.name : typeof e;
            dep.journal.warn(`[internal] identifiant git non enregistré : ${name}`);
          }
          return {
            ok: true,
            saved: id !== null,
            connector_id: id,
            host: id === null ? "" : (readRepoUrl(target)?.host ?? ""),
          };
        },
      },
      {
        methode: "POST",
        chemin: "/api/internal/git/legacy-credentials",
        processus: ["main"],
        acces: "service",
        traiter: async (req) => {
          const { uid, username } = await compteSigne(dep, req);
          const data = base64Strict(parseBody(req, legacyCredentialsRequestSchema).data_b64);
          if (data === null) throw new HttpError(400, "data_b64 requis");
          let refusals = 0;
          // sandbox file the agent can edit: only for a host already registered by the account or an admin
          const n = await base.ecriture(() =>
            importLegacyGitCredentials(
              base,
              uid,
              data,
              { userId: uid, username, ip: null },
              {
                admitted: async (host) =>
                  (await isHostRegistered(base, uid, host)) && serverAllowed(base, uid, host),
                onRefused: () => void (refusals += 1),
              },
            ),
          );
          if (n > 0)
            dep.journal.info(
              `[git] ${n} connecteur(s) importé(s) depuis .git-credentials.json (user=${uid})`,
            );
          if (refusals > 0)
            dep.journal.warn(
              `[git] ${refusals} hôte(s) de .git-credentials.json sans connecteur enregistré : non importé(s) (user=${uid})`,
            );
          return n < 0 ? { ok: false } : { ok: true, created: n, ...(refusals ? { refused: refusals } : {}) };
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "internal-toolhost",
  routes: (ctx) =>
    creerFamilleInterneToolhost({ auth: ctx.auth, journal: ctx.journal.child({ domaine: "interne" }) }),
};
