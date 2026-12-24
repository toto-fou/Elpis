// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/internal.ts — internal sandbox routes for the console (outside the prefixes main relays: never reached from a browser): set aside, restore, /work emptied and sandbox removal, and site credentials, of a deleted account. */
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
import { deleteOwnerCredentials, serviceRequest, currentSessionUrl } from "@elpis/browser";
import { parseBody } from "@elpis/http";
import { auditEvent, usernameFor } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { DefinitionRoute } from "../app";
import { baseHote } from "../base-hote";
import { readService } from "../mcp/browser/sandbox-service";
import { jsonReply } from "../base";
import { uidDe } from "./routes-me";
import { redactedCause } from "../redacted-cause";

/** Body the console sends with a set-aside folder: its stamp (absent from a set-aside: the host's clock). */
const stampBodySchema = z.object({ stamp: z.number().int().optional() });
/** Body of an orphan browser cleanup sent by the core: the age past which a child is closed. */
const cleanupBodySchema = z.object({ older_than_ms: z.number() });
/** Body of a session URL request sent by the core: the Playwright session id. */
const sessionUrlBodySchema = z.object({ session_id: z.string() });

/** Set-aside timestamp the console puts in the body (`stamp`); absent: the host's clock, unless `required`. */
function stampFromBody(request: FastifyRequest, required: boolean): number {
  const stamp = parseBody(request, stampBodySchema.optional())?.stamp;
  if (stamp === undefined && !required) return Date.now();
  if (stamp === undefined || stamp <= 0) throw new HttpError(400, "horodatage invalide");
  return stamp;
}

/** Container removed, then `P` and the snapshots renamed out of reach of account names (the host administrator can recover them); refusal → 502 with the reason. */
async function setAsideAccountSandbox(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const stamp = stampFromBody(request, false);
  const username = await usernameFor(uid);
  forgetPreviewIp(uid);
  const root = realpathLenient(config.SANDBOX_DIR);
  const sb = getUserSandbox(uid, username, path.posix.join(root, safeSandboxName(username), WORK_SUBDIR));
  try {
    await sb.destroy().catch((e: unknown) => {
      throw removalRefusal("sandbox: folder operation refused", e);
    });
    const moved = await mettreBacDeCote(root, safeSandboxName(username), uid, stamp).catch((e: unknown) => {
      throw removalRefusal("sandbox: folder operation refused", e);
    });
    auditEvent({
      userId: uid,
      username,
      action: "user.sandbox.set_aside",
      details: { container: sb.containerName, renamed: moved.length > 0 },
    });
    return jsonReply(reply, { ok: true, renamed: moved.length > 0 });
  } finally {
    resetUserSandboxCache(uid);
  }
}

const REMOVAL_REFUSED = "La suppression de la sandbox a échoué. Demandez à votre administrateur.";

/** Generic 502: the cause (host path included) stays in the server log. */
function removalRefusal(label: string, e: unknown): HttpError {
  warnThrottled(label, redactedCause(e));
  return new HttpError(502, e instanceof ExecError ? e.message : REMOVAL_REFUSED);
}

/** `P` and snapshots set aside under the stamp put back under the account name (the database deletion failed); refusal → 502. */
async function restoreAccountSandbox(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const username = await usernameFor(uid);
  const stamp = stampFromBody(request, true);
  await remettreBacMisDeCote(
    realpathLenient(config.SANDBOX_DIR),
    safeSandboxName(username),
    uid,
    stamp,
  ).catch((e: unknown) => {
    throw removalRefusal("sandbox: folder operation refused", e);
  });
  auditEvent({ userId: uid, username, action: "user.sandbox.restore", details: { stamp } });
  return jsonReply(reply, { ok: true });
}

/** `P` and snapshots set aside under the stamp deleted, /work emptied by the container's root when the host has no right to; refusal → 502 with the reason. */
async function discardAccountSandbox(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const username = await usernameFor(uid);
  const stamp = stampFromBody(request, true);
  const folder = realpathLenient(config.SANDBOX_DIR);
  const sb = getUserSandbox(uid, username, path.posix.join(folder, nomMisDeCote(uid, stamp), WORK_SUBDIR));
  try {
    const [deleted, error] = await supprimerBacMisDeCote(folder, uid, stamp, () => sb.purge());
    if (error !== null)
      throw removalRefusal("sandbox: discarding the set-aside sandbox refused", new Error("refused"));
    auditEvent({ userId: uid, username, action: "user.sandbox.discard", details: { deleted: deleted } });
    return jsonReply(reply, { ok: true, deleted: deleted });
  } finally {
    resetUserSandboxCache(uid);
  }
}

/** /work of the sandbox set aside under the stamp emptied by the container's root (files owned by the container's UID), container removed, admin action audited; without docker, nothing to do; refusal → 502. */
async function purgeWork(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const username = await usernameFor(uid);
  const stamp = stampFromBody(request, true);
  const folder = path.posix.join(realpathLenient(config.SANDBOX_DIR), nomMisDeCote(uid, stamp));
  const sb = getUserSandbox(uid, username, path.posix.join(folder, WORK_SUBDIR));
  try {
    if (which("docker") === null) return jsonReply(reply, { ok: true });
    await sb.purge().catch((e: unknown) => {
      throw removalRefusal("sandbox: folder operation refused", e);
    });
    auditEvent({
      userId: uid,
      username,
      action: "admin.sandbox.purge_work",
      details: { container: sb.containerName, stamp },
    });
    return jsonReply(reply, { ok: true });
  } finally {
    resetUserSandboxCache(uid);
  }
}

/** Site credentials of the envelope's account removed from the host's database (distinct from the core's when `db_path` is set). */
async function purgeAccount(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const uid = uidDe(request);
  const username = await usernameFor(uid);
  const database = baseHote();
  if (database === null) throw new HttpError(503, "base de l'hôte indisponible");
  const credentials = await deleteOwnerCredentials(database, username);
  auditEvent({ userId: uid, username, action: "user.toolhost.purge", details: { credentials } });
  return jsonReply(reply, { ok: true, credentials });
}

/** `POST /cleanup_children` to the browser service of the envelope account's sandbox, without starting it: `{cleaned}`, 0 when the service is stopped or silent. */
async function closeOrphanChildren(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const age = parseBody(request, cleanupBodySchema).older_than_ms;
  if (age < 0) throw new HttpError(400, "older_than_ms invalide");
  const username = await usernameFor(uidDe(request));
  const cleaned = await serviceRequest(readService(username), "/cleanup_children", {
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
  return jsonReply(reply, { cleaned });
}

/** Current URL of the Playwright session `session_id` of the envelope's account, read from its sandbox's service (without starting it); `url` is null on any failure. */
async function sessionUrl(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const id = parseBody(request, sessionUrlBodySchema).session_id;
  if (id === "") throw new HttpError(400, "session_id invalide");
  const username = await usernameFor(uidDe(request));
  const url = await currentSessionUrl(readService(username), username, id).catch((e: unknown) => {
    warnThrottled("sandbox: reading the browser session URL", redactedCause(e));
    return null;
  });
  return jsonReply(reply, { url });
}

export function internalRoutes(): DefinitionRoute[] {
  return [
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/set-aside",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: setAsideAccountSandbox,
    },
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/restore",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: restoreAccountSandbox,
    },
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/discard",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: discardAccountSandbox,
    },
    {
      methode: "POST",
      chemin: "/api/internal/sandbox/purge-work",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: purgeWork,
    },
    {
      methode: "POST",
      chemin: "/api/internal/account/purge",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: purgeAccount,
    },
    {
      methode: "POST",
      chemin: "/api/internal/browser/cleanup-children",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: closeOrphanChildren,
    },
    {
      methode: "POST",
      chemin: "/api/internal/browser/session-url",
      processus: ["toolhost"],
      acces: "enveloppe",
      traiter: sessionUrl,
    },
  ];
}
