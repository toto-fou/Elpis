// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/routes-me.ts — `/api/sandbox/me` (sandbox/routes_lifecycle.py): state of the account's sandbox, choice of the network profile (imposed one read from the envelope), restart, destruction. */
import {
  callDocker,
  bacDuCompte,
  containerName,
  decoderRemplace,
  ensureImageLoaded,
  ExecError,
  getImageLoadState,
  imageStateDict,
  labelFilter,
  loadAdminConfig,
  resetUserSandboxCache,
  resolveNetworkProfileIdFromSettings,
} from "@elpis/sandbox";
import type { SandboxConfig, EtatBac, UserSandbox } from "@elpis/sandbox";
import { decoderUtf8, HttpError, journalDe, warnThrottled, safeSlice, within } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { safeSandboxName } from "@elpis/config";
import { schemaCorpsBacMoi } from "@elpis/contracts";
import { parseBody } from "@elpis/http";
import {
  auditEvent,
  resolveForcedNetworkProfileId,
  resolveNetworkProfileId,
  usernameFor,
} from "@elpis/security";
import type { FastifyRequest } from "fastify";

import type { DefinitionRoute } from "../app";
import { routesOf } from "../routes";
import type { Journal } from "../journal";
import { redactedCause } from "../redacted-cause";

const DEMON_OK_TTL_S = 30;
const DEMON_KO_TTL_S = 5;
const STATS_TTL_S = 8;
let cacheDemon: { expire: number; ok: boolean; info: string } | null = null;
const cacheStats = new Map<number, { expire: number; valeur: unknown }>();

const maintenant = (): number => performance.now() / 1000;

/** For the tests: daemon and statistics caches cleared. */
export function oublierCachesMe(): void {
  cacheDemon = null;
  cacheStats.clear();
}

/** `require_user_id` on the host: the verified identity from the envelope. */
export function uidDe(requete: FastifyRequest): number {
  return Math.trunc(requete.identite?.user_id ?? 0);
}

/** `_reglages_du_profil`: imposed profile and profile from the envelope (the host does not have the accounts database). */
function reglagesDuProfil(uid: number): {
  forced_network_profile_id: string;
  network_profile_id: string;
} {
  return {
    forced_network_profile_id: resolveForcedNetworkProfileId(uid) ?? "",
    network_profile_id: resolveNetworkProfileId(uid) || "",
  };
}

async function demonJoignable(sb: UserSandbox): Promise<[boolean, string]> {
  const t = maintenant();
  if (cacheDemon !== null && t < cacheDemon.expire) return [cacheDemon.ok, cacheDemon.info];
  let r: [boolean, string];
  try {
    r = await sb.daemonReachable();
  } catch (e) {
    r = [false, (e as Error).message];
  }
  cacheDemon = { expire: t + (r[0] ? DEMON_OK_TTL_S : DEMON_KO_TTL_S), ok: r[0], info: r[1] };
  return r;
}

async function statsEnCache(uid: number, sb: UserSandbox): Promise<unknown> {
  const t = maintenant();
  const deja = cacheStats.get(uid);
  if (deja && t < deja.expire) return deja.valeur;
  const valeur = await sb.stats();
  cacheStats.set(uid, { expire: t + STATS_TTL_S, valeur });
  return valeur;
}

/** `asyncio.wait_for`: the call receives the signal (aborted on timeout, like the `CancelledError`) and the wait is handed back on timeout. */
async function avecDelai<T>(ms: number, f: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const signal = AbortSignal.timeout(ms);
  const appel = f(signal);
  // a failure before the deadline reaches the caller through the race; a late one only needs a trace
  appel.catch((e: unknown) =>
    journalDe("sandbox").debug(
      `sandbox: late failure after the deadline (${e instanceof Error ? e.name : "error"})`,
    ),
  );
  return within(appel, { signal });
}

function estDelai(e: unknown): boolean {
  return e instanceof Error && e.name === "TimeoutError";
}

/** Error text: empty for a timeout (`TimeoutError()`). */
function texteErreur(e: unknown): string {
  return estDelai(e) ? "" : e instanceof Error ? e.message : String(e);
}

function id12(etat: EtatBac): string | null {
  return etat.container_id ? safeSlice(etat.container_id, 0, 12) : null;
}

/** `GET /api/sandbox/me`: mode, limits, image state, profiles; creates the container once the image is loaded. */
async function meGet(requete: FastifyRequest, log: Journal): Promise<Dict> {
  const uid = uidDe(requete);
  const username = await usernameFor(uid);
  const reglages = reglagesDuProfil(uid);
  const cfg = loadAdminConfig();
  const sb = await bacDuCompte(uid, username);
  const impose = reglages.forced_network_profile_id.trim();
  let profilId = resolveNetworkProfileIdFromSettings(reglages);
  const profils = cfg.network_profiles.map((p) => ({ ...p }));
  if (!profils.some((p) => p.id === profilId))
    profilId = profils.some((p) => p.id === "isolated") ? "isolated" : (profils[0]?.id ?? "isolated");
  const out: Dict = {
    user_mode: "docker",
    effective_mode: "docker",
    force_admin: cfg.force_user_docker,
    image: cfg.image,
    limits: {
      memory_mb: cfg.memory_mb,
      cpu_quota_pct: cfg.cpu_quota_pct,
      pids_max: cfg.pids_max,
      timeout_s: cfg.timeout_s,
    },
    idle_kill_hours: cfg.idle_kill_hours,
    image_status: imageStateDict(getImageLoadState()),
    network_profile_id: profilId,
    network_profiles: profils,
    network_profile_locked: Boolean(impose),
  };
  const [demonOk, demonInfo] = await demonJoignable(sb);
  out["daemon_ok"] = demonOk;
  out["daemon_info"] = demonInfo;
  if (!demonOk) {
    out["container"] = { error: "daemon unreachable" };
    return out;
  }
  let etatImage = getImageLoadState();
  if (etatImage.status === "not_checked") {
    try {
      etatImage = await ensureImageLoaded(cfg.image);
    } catch (e) {
      log.warn(`[sandbox] image load from GET /me: ${(e as Error).message}`);
    }
  }
  if (etatImage.status === "loading") {
    out["container"] = {
      exists: false,
      running: false,
      container_name: sb.containerName,
      pending: "image_loading",
    };
    return out;
  }
  if (etatImage.status === "loaded") {
    try {
      const st = await avecDelai(30_000, (signal) => sb.ensureRunning(signal));
      out["container"] = {
        exists: st.exists,
        running: st.running,
        container_id: id12(st),
        container_name: st.container_name,
        image: st.image,
        started_at: st.started_at,
      };
      if (st.running) out["stats"] = await statsEnCache(uid, sb);
    } catch (e) {
      out["container"] = estDelai(e)
        ? { exists: false, running: false, container_name: sb.containerName, pending: "container_starting" }
        : { error: texteErreur(e) };
    }
  } else {
    try {
      const st = await sb.status();
      out["container"] = { exists: st.exists, running: st.running, container_name: st.container_name };
    } catch (e) {
      warnThrottled("sandbox: reading the container status", redactedCause(e));
      out["container"] = { running: false };
    }
  }
  return out;
}

/** `_force_cleanup_user_containers`: STOPPED containers of the account (never a running container) removed. */
async function nettoyerConteneursArretes(uid: number, log: Journal): Promise<number> {
  const r = await callDocker(
    [
      "ps",
      "-a",
      ...labelFilter("user_id", String(uid)),
      "--filter",
      "status=exited",
      "--filter",
      "status=dead",
      "--filter",
      "status=created",
      "--format",
      "{{.ID}}",
    ],
    5_000,
    { binary: "docker" },
  );
  if (r.timedOut) throw Object.assign(new Error(""), { name: "TimeoutError" });
  const ids = decoderUtf8(r.output)
    .trim()
    .split("\n")
    .filter((x) => x !== "");
  if (ids.length === 0) return 0;
  log.info(`[sandbox] forced cleanup user_id=${uid}: ${ids.length} container(s) to destroy`);
  const rm = await callDocker(["rm", "-fv", ...ids], 15_000, { binary: "docker" });
  if (rm.timedOut) throw Object.assign(new Error(""), { name: "TimeoutError" });
  resetUserSandboxCache(uid);
  return ids.length;
}

/** Container logs after a failed start: `docker logs --tail 30` (outputs joined), without the "No such container" noise. */
async function journauxConteneur(username: string, log: Journal): Promise<string | null> {
  try {
    const r = await callDocker(["logs", "--tail", "30", containerName(safeSandboxName(username))], 5_000, {
      binary: "docker",
    });
    if (r.timedOut) throw new Error("");
    const texte = decoderRemplace(Buffer.concat([r.output, r.error])).trim();
    if (texte && !texte.includes("No such container")) return safeSlice(texte, -2000);
  } catch (e) {
    log.warn(`[sandbox] logs could not be read: ${(e as Error).message}`);
  }
  return null;
}

/** `POST /api/sandbox/me`: mode (always docker) and network profile, stored by the core, which then applies it (`/api/internal/sandbox/network`); the admin's imposition is authoritative (403). */
async function mePost(requete: FastifyRequest, log: Journal): Promise<Dict> {
  const uid = uidDe(requete);
  const corps = parseBody(requete, schemaCorpsBacMoi);
  let mode = corps.mode ?? "docker";
  const requestedProfile = corps.network_profile_id;
  if (mode !== "folder" && mode !== "docker")
    throw new HttpError(400, `mode must be 'docker' (received ${JSON.stringify(mode)})`);
  if (mode === "folder") {
    log.info("[sandbox] mode 'folder' asked by a legacy client → forced to 'docker'");
    mode = "docker";
  }
  const cfg: SandboxConfig = loadAdminConfig();
  const ancienProfil = resolveNetworkProfileId(uid) || "isolated";
  const impose = reglagesDuProfil(uid).forced_network_profile_id.trim();
  const profil = requestedProfile ?? ancienProfil;
  if (impose && profil !== impose)
    throw new HttpError(
      403,
      `Your network profile is set by the administrator (${JSON.stringify(impose)}) and cannot be changed here.`,
    );
  if (requestedProfile !== undefined && !cfg.network_profiles.some((p) => p.id === profil))
    throw new HttpError(
      400,
      `Network profile ${JSON.stringify(profil)} not found. Available: ` +
        `${JSON.stringify(cfg.network_profiles.map((p) => p.id))}`,
    );
  // Without a transmitted imposition (main without a database), a profile change cannot be checked: refused.
  if (resolveForcedNetworkProfileId(uid) === null && profil !== ancienProfil)
    throw new HttpError(
      503,
      "Forced network profile not transmitted by the application: try again in a moment.",
    );
  const username = await usernameFor(uid);
  log.info(
    ancienProfil !== profil
      ? `[sandbox] user_id=${uid} (${username}) — profil: ${ancienProfil} → ${profil}`
      : `[sandbox] user_id=${uid}: no change (mode=docker profile=${profil})`,
  );
  auditEvent({
    userId: uid,
    username,
    action: "user.sandbox.mode",
    details: { mode, network_profile_id: profil },
  });
  const amorce: Dict = {};
  const etatImage = await ensureImageLoaded(cfg.image);
  amorce["image_status"] = imageStateDict(etatImage);
  if (etatImage.status === "loaded") {
    try {
      const sb = await bacDuCompte(uid, username);
      const st = await avecDelai(60_000, (signal) => sb.ensureRunning(signal));
      amorce["container"] = { running: st.running, container_name: st.container_name, profile_id: profil };
    } catch (e) {
      const conteneur: Dict = { error: texteErreur(e) };
      amorce["container"] = conteneur;
      log.warn(`[sandbox] bootstrap failed user_id=${uid}: ${texteErreur(e)}`);
      const journaux =
        (e instanceof ExecError ? e.containerLogs : null) || (await journauxConteneur(username, log));
      if (journaux) log.warn(`[sandbox] container logs (last):\n${safeSlice(journaux, -1000)}`);
      try {
        const n = estDelai(e) ? 0 : await nettoyerConteneursArretes(uid, log);
        if (n) log.info(`[sandbox] ${n} zombie container(s) cleaned up`);
      } catch (err) {
        log.warn(`[sandbox] zombie cleanup failed: ${texteErreur(err)}`);
      }
    }
  }
  return { ok: true, mode, network_profile_id: profil, bootstrap: amorce };
}

/** `POST /api/sandbox/me/restart`: container destroyed then recreated (corrupted state, OOM). */
async function meRestart(requete: FastifyRequest, log: Journal): Promise<Dict> {
  const uid = uidDe(requete);
  const username = await usernameFor(uid);
  const cfg = loadAdminConfig();
  const sb = await bacDuCompte(uid, username);
  const etat = await sb.status();
  if (!etat.exists) throw new HttpError(400, "No container to restart. Start it first in your settings.");
  const etatImage = await ensureImageLoaded(cfg.image, { blocking: true });
  if (etatImage.status !== "loaded")
    throw new HttpError(503, `Image unavailable: ${etatImage.error || etatImage.progress_msg}`);
  log.info(`[sandbox] restart asked: ${sb.containerName}`);
  let st: EtatBac;
  try {
    st = await sb.restart();
    log.info(`[sandbox] restart OK: ${String(st.container_name)} running=${st.running ? "True" : "False"}`);
  } catch (e) {
    log.error(`[sandbox] restart failed: ${texteErreur(e)}`);
    throw new HttpError(502, `Restart failed: ${texteErreur(e)}`);
  }
  auditEvent({
    userId: uid,
    username,
    action: "user.sandbox.restart",
    details: { container: st.container_name },
  });
  return {
    ok: true,
    container: { running: st.running, container_name: st.container_name, container_id: id12(st) },
  };
}

/** `DELETE /api/sandbox/me`: container destroyed (RAM freed), directory kept. */
async function meDelete(requete: FastifyRequest): Promise<Dict> {
  const uid = uidDe(requete);
  const username = await usernameFor(uid);
  const sb = await bacDuCompte(uid, username);
  try {
    await sb.destroy();
  } catch (e) {
    throw new HttpError(502, `Destroy failed: ${texteErreur(e)}`);
  }
  auditEvent({
    userId: uid,
    username,
    action: "user.sandbox.destroy",
    details: { container: sb.containerName },
  });
  return { ok: true };
}

export function routesMe(log: Journal): DefinitionRoute[] {
  const route = routesOf("enveloppe");
  return [
    route("GET", "/api/sandbox/me", (q) => meGet(q, log)),
    route("POST", "/api/sandbox/me", (q) => mePost(q, log)),
    route("POST", "/api/sandbox/me/restart", (q) => meRestart(q, log)),
    route("DELETE", "/api/sandbox/me", meDelete),
  ];
}
