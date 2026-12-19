// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/interne.ts — routes internes du bac pour la console (hors des préfixes relayés par main : jamais atteintes depuis un navigateur) : mise de côté, remise en place, /work vidé et suppression du bac, et identifiants de sites, d'un compte supprimé. */
import path from "node:path";

import {
  ExecError,
  forgetPreviewIp,
  getUserSandbox,
  mettreBacDeCote,
  nomMisDeCote,
  remettreBacMisDeCote,
  resetUserSandboxCache,
  supprimerBacMisDeCote,
  which,
  WORK_SUBDIR,
} from "@elpis/sandbox";
import { HttpError, realpathLenient, warnThrottled } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { deleteOwnerCredentials, requeteService, urlCouranteDeSession } from "@elpis/browser";
import { parseBody } from "@elpis/http";
import { auditEvent, usernameFor } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { DefinitionRoute } from "../app";
import { baseHote } from "../base-hote";
import { readService } from "../mcp/browser/sandbox-service";
import { reponseJson } from "../socle";
import { uidDe } from "./routes-me";
import { redactedCause } from "../redacted-cause";

/** Body the console sends with a set-aside folder: its stamp (absent from a set-aside: the host's clock). */
const stampBodySchema = z.object({ stamp: z.number().int().optional() });
/** Body of an orphan browser cleanup sent by the core: the age past which a child is closed. */
const cleanupBodySchema = z.object({ older_than_ms: z.number() });
/** Body of a session URL request sent by the core: the Playwright session id. */
const sessionUrlBodySchema = z.object({ session_id: z.string() });

/** Horodatage de mise de côté posé par la console dans le corps (`stamp`) ; absent : l'heure de l'hôte, sauf si `exige`. */
function horodatageDuCorps(requete: FastifyRequest, exige: boolean): number {
  const stamp = parseBody(requete, stampBodySchema.optional())?.stamp;
  if (stamp === undefined && !exige) return Date.now();
  if (stamp === undefined || stamp <= 0) throw new HttpError(400, "horodatage invalide");
  return stamp;
}

/** Conteneur retiré, puis `P` et les instantanés renommés hors de portée des noms de comptes (récupérable par l'administrateur de l'hôte) ; refus → 502 avec la raison. */
async function mettreBacDeCoteDuCompte(
  requete: FastifyRequest,
  reponse: FastifyReply,
): Promise<FastifyReply> {
  const uid = uidDe(requete);
  const stamp = horodatageDuCorps(requete, false);
  const username = await usernameFor(uid);
  forgetPreviewIp(uid);
  const racine = realpathLenient(config.SANDBOX_DIR);
  const sb = getUserSandbox(uid, username, path.posix.join(racine, safeSandboxName(username), WORK_SUBDIR));
  try {
    await sb.destroy().catch((e: unknown) => {
      throw refusSuppression("sandbox: folder operation refused", e);
    });
    const mis = await mettreBacDeCote(racine, safeSandboxName(username), uid, stamp).catch((e: unknown) => {
      throw refusSuppression("sandbox: folder operation refused", e);
    });
    auditEvent({
      userId: uid,
      username,
      action: "user.sandbox.set_aside",
      details: { container: sb.containerName, renamed: mis.length > 0 },
    });
    return reponseJson(reponse, { ok: true, renamed: mis.length > 0 });
  } finally {
    resetUserSandboxCache(uid);
  }
}

const SUPPRESSION_REFUSEE = "La suppression de la sandbox a échoué. Demandez à votre administrateur.";

/** 502 générique : la cause (chemin de l'hôte compris) reste au journal du serveur. */
function refusSuppression(label: string, e: unknown): HttpError {
  warnThrottled(label, redactedCause(e));
  return new HttpError(502, e instanceof ExecError ? e.message : SUPPRESSION_REFUSEE);
}

/** `P` et instantanés mis de côté sous l'horodatage remis sous le nom du compte (la suppression en base a échoué) ; refus → 502. */
async function remettreBacDuCompte(requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(requete);
  const username = await usernameFor(uid);
  const stamp = horodatageDuCorps(requete, true);
  await remettreBacMisDeCote(
    realpathLenient(config.SANDBOX_DIR),
    safeSandboxName(username),
    uid,
    stamp,
  ).catch((e: unknown) => {
    throw refusSuppression("sandbox: folder operation refused", e);
  });
  auditEvent({ userId: uid, username, action: "user.sandbox.restore", details: { stamp } });
  return reponseJson(reponse, { ok: true });
}

/** `P` et instantanés mis de côté sous l'horodatage supprimés, /work vidé par le root du conteneur si l'hôte n'en a pas le droit ; refus → 502 avec la raison. */
async function supprimerBacMisDeCoteDuCompte(
  requete: FastifyRequest,
  reponse: FastifyReply,
): Promise<FastifyReply> {
  const uid = uidDe(requete);
  const username = await usernameFor(uid);
  const stamp = horodatageDuCorps(requete, true);
  const dossier = realpathLenient(config.SANDBOX_DIR);
  const sb = getUserSandbox(uid, username, path.posix.join(dossier, nomMisDeCote(uid, stamp), WORK_SUBDIR));
  try {
    const [supprime, erreur] = await supprimerBacMisDeCote(dossier, uid, stamp, () => sb.purge());
    if (erreur !== null)
      throw refusSuppression("sandbox: discarding the set-aside sandbox refused", new Error("refused"));
    auditEvent({ userId: uid, username, action: "user.sandbox.discard", details: { deleted: supprime } });
    return reponseJson(reponse, { ok: true, deleted: supprime });
  } finally {
    resetUserSandboxCache(uid);
  }
}

/** /work du bac mis de côté sous l'horodatage vidé par le root du conteneur (fichiers à l'UID du conteneur), conteneur retiré, action de l'admin auditée ; sans docker, rien à faire ; refus → 502. */
async function purgerTravail(requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(requete);
  const username = await usernameFor(uid);
  const stamp = horodatageDuCorps(requete, true);
  const dossier = path.posix.join(realpathLenient(config.SANDBOX_DIR), nomMisDeCote(uid, stamp));
  const sb = getUserSandbox(uid, username, path.posix.join(dossier, WORK_SUBDIR));
  try {
    if (which("docker") === null) return reponseJson(reponse, { ok: true });
    await sb.purge().catch((e: unknown) => {
      throw refusSuppression("sandbox: folder operation refused", e);
    });
    auditEvent({
      userId: uid,
      username,
      action: "admin.sandbox.purge_work",
      details: { container: sb.containerName, stamp },
    });
    return reponseJson(reponse, { ok: true });
  } finally {
    resetUserSandboxCache(uid);
  }
}

/** Identifiants de sites du compte de l'enveloppe retirés de la base de l'hôte (distincte de celle du core quand `db_path` est posé). */
async function purgerCompte(requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(requete);
  const username = await usernameFor(uid);
  const base = baseHote();
  if (base === null) throw new HttpError(503, "base de l'hôte indisponible");
  const credentials = await deleteOwnerCredentials(base, username);
  auditEvent({ userId: uid, username, action: "user.toolhost.purge", details: { credentials } });
  return reponseJson(reponse, { ok: true, credentials });
}

/** `POST /cleanup_children` au service navigateur du bac du compte de l'enveloppe, sans le démarrer : `{cleaned}`, 0 si le service est arrêté ou muet. */
async function fermerEnfantsOrphelins(requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const age = parseBody(requete, cleanupBodySchema).older_than_ms;
  if (age < 0) throw new HttpError(400, "older_than_ms invalide");
  const username = await usernameFor(uidDe(requete));
  const cleaned = await requeteService(readService(username), "/cleanup_children", {
    methode: "POST",
    entetes: { "content-type": "application/json" },
    corps: JSON.stringify({ older_than_ms: age }),
    delaiMs: 5000,
  })
    .then((r) => {
      const d =
        r.statut === 200 ? (JSON.parse(r.corps.toString("utf8")) as { cleaned?: unknown } | null) : null;
      return typeof d?.cleaned === "number" ? d.cleaned : 0;
    })
    .catch((e: unknown) => {
      warnThrottled("sandbox: browser children cleanup", redactedCause(e));
      return 0;
    });
  return reponseJson(reponse, { cleaned });
}

/** URL courante de la session Playwright `session_id` du compte de l'enveloppe, lue au service de son bac (sans le démarrer) ; `url` nul au moindre échec. */
async function urlDeSession(requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const id = parseBody(requete, sessionUrlBodySchema).session_id;
  if (id === "") throw new HttpError(400, "session_id invalide");
  const username = await usernameFor(uidDe(requete));
  const url = await urlCouranteDeSession(readService(username), username, id).catch((e: unknown) => {
    warnThrottled("sandbox: reading the browser session URL", redactedCause(e));
    return null;
  });
  return reponseJson(reponse, { url });
}

export function routesInternes(): DefinitionRoute[] {
  return [
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/set-aside",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: mettreBacDeCoteDuCompte,
    },
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/restore",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: remettreBacDuCompte,
    },
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/discard",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: supprimerBacMisDeCoteDuCompte,
    },
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/purge-work",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: purgerTravail,
    },
    {
      methode: "POST",
      chemin: "/api/internal/account/purge",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: purgerCompte,
    },
    {
      methode: "POST",
      chemin: "/api/internal/browser/cleanup-children",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: fermerEnfantsOrphelins,
    },
    {
      methode: "POST",
      chemin: "/api/internal/browser/session-url",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: urlDeSession,
    },
  ];
}
