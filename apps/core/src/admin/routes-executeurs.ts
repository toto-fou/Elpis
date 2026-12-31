// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-executeurs.ts — `/api/admin` of the executors and tool hosts: sandbox settings, Docker health, containers of the accounts, GC; placements and migration between hosts. */
import { getUsernameById, storedSettingsFromText } from "@elpis/auth";
import {
  allowedRunArgs,
  chargerConfigBac,
  effectiveImage,
  checkMounts,
  resolveNetworkProfileIdFromSettings,
} from "@elpis/sandbox/shared";
import { configFile } from "@elpis/config";
import { estBoucleIp, HttpError, texteIp, warnThrottled, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsExecuteurs, schemaCorpsPlacement } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { intParam, parseBody, parseParams } from "@elpis/http";
import { hostAddresses } from "@elpis/security";
import type { MachineAddresses } from "@elpis/security";
import type { FastifyRequest } from "fastify";

import { modifierConfigJson } from "./config-sous-verrou";
import {
  actionConteneur,
  comptesDesProfils,
  configAssainie,
  conteneursPerimes,
  controleSante,
  gcIdleContainers,
  listerConteneurs,
  profilsAssainis,
  vueExecuteurs,
} from "./executeurs";
import { reglagesJobs } from "../jobs/reglages";
import { hotesDeclares, listPlacements, migrateUser, sonderHote, unassign } from "./hotes-outils";
import type { Acteur } from "./hote-console";
import type { Journal } from "../journal";
import { auditerRequete as auditer } from "../audit-log/auditer";
import { assign, countsByHost } from "../relay/placement";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { syncUserMirror } from "../skills/bibliotheque";
import type { CoreModule } from "../core-module";

interface DependancesAdminExecuteurs {
  readonly base: Base;
  readonly journal: Journal;
  /** `_sync_user_mirror` after a migration; by default the mirror of the account's skills. */
  readonly synchroniserMiroir?: (uid: number) => Promise<void>;
  /** Listing of the machine that the console shows ("host" protection); by default that of the relays. */
  readonly machine?: () => Promise<MachineAddresses>;
}

const route = routesOf(["admin"], "admin");

const idCompte = (req: FastifyRequest): number =>
  parseParams(req, { path: { user_id: intParam() } }).path.user_id;

// ── Executors ────────────────────────────────────────────────────────────────

/** Mounts of `extra_run_args` checked on disk before the write (400 otherwise); the rest of the filtering is that of `configAssainie`. */
async function exigerMontages(bruts: unknown): Promise<void> {
  if (!Array.isArray(bruts)) return;
  const textes = bruts.filter((x): x is string => typeof x === "string").map((x) => x.trim());
  const v = await checkMounts(allowedRunArgs(textes.filter(Boolean)).allowed);
  if (v.refused.length > 0)
    throw new HttpError(400, `extra_run_args: mount refused: ${v.refused.join(", ")}`);
}

/** Account of the admin session, in whose name the tool host is called. */
const acteurDe = (req: FastifyRequest): Acteur | undefined => req.utilisateur;

async function enregistrer(req: FastifyRequest): Promise<Dict> {
  const { executors: nouveau } = parseBody(req, schemaCorpsExecuteurs);
  const avertissements: string[] = [];
  const profils = profilsAssainis(nouveau, avertissements);
  await exigerMontages(nouveau["extra_run_args"]);
  let assainie: Dict = {};
  await modifierConfigJson((cfg) => {
    assainie = configAssainie(
      nouveau,
      Object.hasOwn(cfg, "executors") ? cfg["executors"] : undefined,
      profils,
    );
    cfg["executors"] = assainie;
  });
  auditer(req, "admin.executors.update", { force_user_docker: assainie["force_user_docker"] });
  const perimes = await conteneursPerimes(acteurDe(req), chargerConfigBac().allow_sudo);
  return { ok: true, config: assainie, warnings: avertissements, stale_containers: perimes };
}

/** IPv4 addresses of the machine for the console, loopback excluded; `null` if the listing fails. */
async function machineVue(dep: DependancesAdminExecuteurs): Promise<{ addresses: string[] } | null> {
  try {
    const { addresses } = await (dep.machine ?? hostAddresses)();
    const ipv4 = addresses.filter((a) => a.version === 4 && !estBoucleIp(a)).map(texteIp);
    return { addresses: [...new Set(ipv4)].sort() };
  } catch (e) {
    warnThrottled("[admin] host network report unavailable", e);
    return null;
  }
}

/** A tool host declared elsewhere than on this machine (URL neither loopback nor on a listed address): its sandboxes do not get the listing made here; unreadable manifest: none. */
function hotesDistants(adresses: readonly string[]): boolean {
  let declares: ReturnType<typeof hotesDeclares>;
  try {
    declares = hotesDeclares();
  } catch (e) {
    warnThrottled("[admin] tool host manifest unreadable", e);
    return false;
  }
  for (const spec of declares.hotes.values()) {
    let nom: string;
    try {
      nom = new URL((spec.url ?? "").trim()).hostname.replace(/^\[|\]$/gu, "").toLowerCase();
    } catch {
      continue;
    }
    if (nom !== "localhost" && nom !== "::1" && !nom.startsWith("127.") && !adresses.includes(nom))
      return true;
  }
  return false;
}

/** Current state: running containers to recreate (old settings), accounts of each profile, machine listing and presence of remote tool hosts. */
async function etat(dep: DependancesAdminExecuteurs, req: FastifyRequest): Promise<Dict> {
  const cfg = chargerConfigBac();
  const perimes = await conteneursPerimes(acteurDe(req), cfg.allow_sudo);
  const lignes = await dep.base.all<{ id: number; username: string; settings_json: unknown }>(
    "SELECT id, username, settings_json FROM users ORDER BY username ASC",
  );
  const comptes = comptesDesProfils(
    lignes.map((l) => ({
      id: l.id,
      username: l.username,
      reglages: storedSettingsFromText(l.settings_json, l.id),
    })),
    cfg.network_profiles,
    (reglages) => resolveNetworkProfileIdFromSettings(reglages),
  );
  const machine = await machineVue(dep);
  return {
    ok: true,
    stale_containers: perimes,
    accounts: comptes,
    machine,
    remote_toolhosts: hotesDistants(machine?.addresses ?? []),
  };
}

async function sante(req: FastifyRequest): Promise<Dict> {
  chargerConfigBac();
  return controleSante(acteurDe(req), effectiveImage(configFile().executors.image));
}

/** Stop or destruction of an account's sandbox: 404 without an account, sandbox configuration re-read, then the command through the tool host under a lock. */
async function actionBac(
  dep: DependancesAdminExecuteurs,
  req: FastifyRequest,
  action: "stop" | "destroy",
): Promise<Dict> {
  const uid = idCompte(req);
  const nom = await getUsernameById(dep.base, uid);
  if (!nom) throw new HttpError(404, `User ${uid} not found`);
  chargerConfigBac();
  await actionConteneur({ id: uid, username: nom }, action);
  auditer(req, `admin.sandbox.${action}`, { target_user_id: uid, target_username: nom });
  return { ok: true };
}

async function nettoyer(req: FastifyRequest): Promise<Dict> {
  const arretes = await gcIdleContainers(acteurDe(req), chargerConfigBac().idle_kill_hours);
  auditer(req, "admin.sandbox.gc", { stopped: arretes });
  return { ok: true, stopped: arretes };
}

// ── Tool hosts ───────────────────────────────────────────────────────────────

async function hotes(dep: DependancesAdminExecuteurs): Promise<Dict> {
  const { hotes: declares, placement } = hotesDeclares();
  const comptes = await countsByHost();
  const sondes = await Promise.all(
    [...declares].map(async ([id, spec]) => ({
      ...(await sonderHote(id, spec)),
      accounts: comptes.get(id) ?? 0,
    })),
  );
  const affectations: Dict[] = [];
  for (const pl of await listPlacements(dep.base)) {
    let username = "";
    try {
      username = (await getUsernameById(dep.base, pl.user_id)) || "";
    } catch (e) {
      warnThrottled("[admin] placement username lookup failed", e);
    }
    affectations.push({ ...pl, username });
  }
  return { ok: true, hosts: sondes, placement: { ...placement }, placements: affectations };
}

/** The requested host, trimmed; 404 for a host that is not declared. */
function hoteDemande(req: FastifyRequest): string {
  const hostId = parseBody(req, schemaCorpsPlacement).host_id.trim();
  if (!hotesDeclares().hotes.has(hostId)) throw new HttpError(404, `unknown host: ${hostId}`);
  return hostId;
}

async function affecter(req: FastifyRequest): Promise<Dict> {
  const uid = idCompte(req);
  const hostId = hoteDemande(req);
  await assign(uid, hostId);
  auditer(req, "admin.toolhosts.assign", { user_id: uid, host_id: hostId });
  return { ok: true, user_id: uid, host_id: hostId };
}

async function migrer(dep: DependancesAdminExecuteurs, req: FastifyRequest): Promise<Dict> {
  const uid = idCompte(req);
  const hostId = hoteDemande(req);
  let res: Dict;
  try {
    res = await migrateUser(uid, hostId, dep.synchroniserMiroir ?? syncUserMirror);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    dep.journal.warn(`[toolhosts] migration of ${uid} to ${hostId}: ${safeSlice(message, 0, 300)}`);
    throw new HttpError(502, `migration impossible: ${message}`);
  }
  auditer(req, "admin.toolhosts.migrate", {
    user_id: uid,
    ...Object.fromEntries(Object.entries(res).filter(([k]) => k !== "ok")),
  });
  return res;
}

async function desaffecter(dep: DependancesAdminExecuteurs, req: FastifyRequest): Promise<Dict> {
  const uid = idCompte(req);
  await unassign(dep.base, uid);
  auditer(req, "admin.toolhosts.unassign", { user_id: uid });
  return { ok: true };
}

export function creerFamilleAdminExecuteurs(dep: DependancesAdminExecuteurs): Famille {
  return {
    nom: "admin-executeurs",
    routes: [
      route("GET", "/api/admin/executors", () => vueExecuteurs(configFile().executors, reglagesJobs())),
      route("POST", "/api/admin/executors", (req) => enregistrer(req)),
      route("GET", "/api/admin/executors/healthcheck", (req) => sante(req)),
      route("GET", "/api/admin/executors/status", (req) => etat(dep, req)),
      route("GET", "/api/admin/sandbox/containers", (req) => listerConteneurs(acteurDe(req))),
      route("POST", "/api/admin/sandbox/containers/:user_id/stop", (req) => actionBac(dep, req, "stop")),
      route("DELETE", "/api/admin/sandbox/containers/:user_id", (req) => actionBac(dep, req, "destroy")),
      route("POST", "/api/admin/sandbox/gc", (req) => nettoyer(req)),
      route("GET", "/api/admin/toolhosts", () => hotes(dep)),
      route("POST", "/api/admin/toolhosts/placements/:user_id", (req) => affecter(req)),
      route("POST", "/api/admin/toolhosts/placements/:user_id/migrate", (req) => migrer(dep, req)),
      route("DELETE", "/api/admin/toolhosts/placements/:user_id", (req) => desaffecter(dep, req)),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-executors",
  routes: (ctx) =>
    creerFamilleAdminExecuteurs({ base: ctx.base, journal: ctx.journal.child({ domaine: "admin" }) }),
};
