// SPDX-License-Identifier: MIT
/** apps/core/src/admin/executeurs.ts — sandbox settings seen and validated by the console, containers of the accounts listed by the tool host. */
import type { StoredSettings } from "@elpis/auth";
import {
  bareIp,
  dansReseau,
  estDict,
  HttpError,
  parseNetwork,
  parseNetworks,
  safeSlice,
  trimEndChars,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { METADATA_RANGES } from "@elpis/common/network-ranges";
import {
  ACCES_GIT,
  allowedRunArgs,
  assainirSeuilsDisque,
  configBacDepuis,
  DEFAULT_IMAGE,
  diskThresholdsFrom,
  DOMAIN_RE,
  effectiveImage,
  gitRuleFrom,
  ipv4Canonique,
  networkProfileFrom,
  PROFILE_ID_RE,
  resolveurValide,
  RUN_SPEC,
  serveurGitCanonique,
} from "@elpis/sandbox/shared";
import { configFileOf, UNREADABLE } from "@elpis/config";
import type { ExecutorsSection, NetworkProfileEntry } from "@elpis/config";
import type { ReglagesJobs } from "@elpis/contracts";

import { t } from "../language";
import { assainirReglagesJobs, reglagesJobsDepuis } from "../jobs/reglages";
import {
  readExecutorSettings,
  readProfileBody,
  readProfileEntries,
  readProfileHead,
  wholeNumber,
} from "./executors-body-schema";
import type { ProfileBody } from "./executors-body-schema";
import { appelerConsole } from "./hote-console";
import { labelUserId, runningContainerRows, stoppedContainerNames } from "./host-replies-schema";
import type { Acteur } from "./hote-console";

const MODES = ["none", "bridge", "allowlist_ip"];
const EXEC_USER_RE = /^[0-9]{1,7}:[0-9]{1,7}$/u;
const RUNTIME_RE = /^[A-Za-z0-9._-]+$/u;
const METADATA = parseNetworks(METADATA_RANGES);
/** `get_image_load_state().to_dict()` of the admin process, which never loads an image. */
const ETAT_CHARGEMENT_IMAGE = {
  status: "not_checked",
  image: null,
  archive_path: null,
  progress_msg: "",
};
const INDICE_HOTE = "Ask your administrator to check the tool host.";

/** `NetworkProfile.to_dict()` of the default profile ("isolated"). */
function profilIsoleDict(): Dict {
  return {
    id: "isolated",
    name: "Fully isolated",
    mode: "none",
    ips: [],
    description: "No network access. Highest security.",
    domains: [],
    ports: [],
    dns: [],
  };
}

const SILENT = (): void => undefined;

/** A profile entry as the editor shows it: the forms the config schema reads (protections as the sandbox reads them, Git rule as applied); the built-in isolated profile shows its fixed network. */
function profileForConsole(entry: NetworkProfileEntry): Dict {
  const applied = networkProfileFrom(entry, SILENT);
  if (applied?.id === "isolated") return { ...applied };
  return {
    id: entry.id,
    name: entry.name === UNREADABLE ? entry.id : entry.name,
    mode: entry.mode,
    ips: [...entry.ips],
    description: entry.description,
    domains: [...entry.domains],
    ports: [...entry.ports],
    dns: [...entry.dns],
    block_metadata: entry.block_metadata,
    block_lan: entry.block_lan,
    block_host: entry.block_host,
    ...gitRuleFrom(entry, entry.id, SILENT),
  };
}

/** `GET /api/admin/executors`: the executors settings as the sandbox reads them (`section` and `jobs` are the typed readings of config.json), and the effective image. */
export function vueExecuteurs(section: ExecutorsSection, jobs: ReglagesJobs): Dict {
  const applied = configBacDepuis(section, SILENT);
  const profils = section.network_profiles.map(profileForConsole);
  // The console posts the options back: they are shown as stored (blank items dropped) unless the sandbox refuses part of them.
  const storedItems =
    section.extra_run_args === UNREADABLE ? null : section.extra_run_args.filter((x) => x.trim() !== "");
  const storedOptions =
    storedItems !== null && allowedRunArgs(storedItems).refused.length === 0 ? storedItems : null;
  return {
    config: {
      limits: { ...section.limits },
      force_user_docker: section.force_user_docker,
      idle_kill_hours: section.idle_kill_hours,
      network_profiles: profils.length > 0 ? profils : [profilIsoleDict()],
      exec_user: applied.exec_user,
      runtime: applied.runtime,
      extra_run_args: storedOptions ?? applied.extra_run_args,
      allow_sudo: section.allow_sudo,
      jobs,
      disk: diskThresholdsFrom(section.disk),
    },
    image: effectiveImage(section.image),
  };
}

/** Validation of an `allowlist_ip` profile: IP/CIDR, domains, ports and resolvers, with their limits. */
function validerListeBlanche(
  pid: string,
  ips: readonly string[],
  domaines: readonly string[],
  portsBruts: readonly unknown[],
  dns: readonly string[],
  avertissements: string[],
): number[] {
  const p = JSON.stringify(pid);
  if (ips.length === 0 && domaines.length === 0)
    throw new HttpError(400, `Profile ${p}: allowlist_ip without IP or domain`);
  for (const ip of ips) {
    const net = parseNetwork(ip);
    if (net === null)
      throw new HttpError(400, `Profile ${p}: invalid IP ${JSON.stringify(ip)} (use an IP or CIDR)`);
    if (net.version !== 4)
      throw new HttpError(400, `Profile ${p}: ${JSON.stringify(ip)} is an IPv6 (IPv4 or IPv4 CIDR only)`);
    const exact = bareIp(ip);
    if (net.masque === 0n)
      avertissements.push(t("server:sandbox_warning.whole_internet", { profile: p, address: ip }));
    else if (exact !== null && METADATA.some((r) => dansReseau(exact, r)))
      avertissements.push(t("server:sandbox_warning.metadata", { profile: p, address: ip }));
  }
  if (ips.length > 64) throw new HttpError(400, `Profile ${p}: too many IPs (max 64)`);
  for (const dom of domaines)
    if (!DOMAIN_RE.test(dom)) throw new HttpError(400, `Profile ${p}: invalid domain ${JSON.stringify(dom)}`);
  if (domaines.length > 32) throw new HttpError(400, `Profile ${p}: too many domains (max 32)`);
  const ports: number[] = [];
  for (const x of portsBruts) {
    const port = wholeNumber(x);
    if (port === undefined) throw new HttpError(400, `Profile ${p}: invalid port ${JSON.stringify(x)}`);
    if (!(port >= 1 && port <= 65535))
      throw new HttpError(400, `Profile ${p}: port out of range ${String(port)}`);
    ports.push(port);
  }
  if (ports.length > 32) throw new HttpError(400, `Profile ${p}: too many ports (max 32)`);
  for (const ip of dns)
    if (resolveurValide(ip) === null)
      throw new HttpError(400, `Profile ${p}: invalid DNS resolver ${JSON.stringify(ip)} (IPv4 expected)`);
  if (dns.length > 4) throw new HttpError(400, `Profile ${p}: too many resolvers (max 4)`);
  return ports;
}

/** Git rule of a profile as entered in the console: `git_access` among the three (absent or `null`: the listed servers, as at read time), servers as a list and in canonical form, 32 at most. */
function regleGitSaisie(pid: string, p: ProfileBody): Dict {
  const acces = p.git_access ?? "servers";
  if (typeof acces !== "string" || !(ACCES_GIT as readonly string[]).includes(acces))
    throw new HttpError(400, `Profile ${JSON.stringify(pid)}: invalid git_access (all, servers or accounts)`);
  const serveurs: string[] = [];
  for (const brut of p.git_servers) {
    const v = serveurGitCanonique(brut);
    if (v === null)
      throw new HttpError(
        400,
        `Profile ${JSON.stringify(pid)}: invalid Git server ${JSON.stringify(brut)} (host[:port] or host/organization)`,
      );
    if (!serveurs.includes(v)) serveurs.push(v);
  }
  if (serveurs.length > 32)
    throw new HttpError(400, `Profile ${JSON.stringify(pid)}: too many Git servers (max 32)`);
  return { git_access: acces, git_servers: acces === "servers" ? serveurs : [] };
}

/** Network profiles of a `POST /api/admin/executors`: validated, "isolated" re-anchored on "none", non-blocking warnings. */
export function profilsAssainis(nouveau: Dict, avertissements: string[]): Dict[] {
  const sortie: Dict[] = [];
  const vus = new Set<string>();
  for (const [index, entry] of readProfileEntries(nouveau).entries()) {
    if (!estDict(entry)) continue;
    const head = readProfileHead(entry, index);
    const pid = safeSlice(head.id, 0, 32);
    const nom = safeSlice(head.name, 0, 60);
    if (!pid || !nom) continue;
    const p = readProfileBody(pid, entry);
    if (!PROFILE_ID_RE.test(pid))
      throw new HttpError(
        400,
        `invalid profile id: ${JSON.stringify(pid)} (lowercase letters, digits, _ or -)`,
      );
    if (vus.has(pid)) throw new HttpError(400, `duplicate profile id: ${JSON.stringify(pid)}`);
    vus.add(pid);
    let mode = p.mode === undefined ? "none" : p.mode;
    if (typeof mode !== "string" || !MODES.includes(mode))
      throw new HttpError(400, `invalid mode for profile ${JSON.stringify(pid)}`);
    if (pid === "isolated" && mode !== "none") {
      avertissements.push(t("server:sandbox_warning.isolated_mode"));
      mode = "none";
    }
    let ips = p.ips;
    let domaines = p.domains.map((x) => trimEndChars(x.toLowerCase(), "."));
    let dns = p.dns;
    const portsBruts = (p.ports ?? []).filter((x) => typeof x !== "string" || x.trim() !== "");
    let ports: number[] = [];
    if (mode === "allowlist_ip") {
      ports = validerListeBlanche(pid, ips, domaines, portsBruts, dns, avertissements);
      ips = ips.map((x) => ipv4Canonique(x) ?? x);
      dns = dns.map((x) => resolveurValide(x) ?? x);
    } else [ips, domaines, dns] = [[], [], []];
    // Only an open profile has protections.
    const protections =
      mode === "bridge"
        ? { block_metadata: p.block_metadata, block_lan: p.block_lan, block_host: p.block_host }
        : {};
    sortie.push({
      id: pid,
      name: nom,
      mode,
      ips,
      domains: domaines,
      ports,
      dns,
      description: safeSlice(p.description, 0, 200),
      ...protections,
      ...regleGitSaisie(pid, p),
    });
  }
  if (sortie.length > 20) throw new HttpError(400, "Too many profiles (max 20)");
  return sortie;
}

/** Bounds of the cgroup limits, in the order they are checked. */
const BORNES: readonly [string, number, number][] = [
  ["memory_mb", 256, 65536],
  ["cpu_quota_pct", 10, 1600],
  ["pids_max", 16, 8192],
  ["timeout_s", 5, 7200],
];

/** Rest of the validation, against the current `executors` section (`cur`): an advanced field missing from the POST is kept, and so is the third-party image. */
export function configAssainie(nouveau: Dict, cur: unknown, profils: Dict[]): Dict {
  if (cur !== undefined && cur !== null && !estDict(cur))
    throw new Error("the executors section of config.json is not an object");
  const stored = configFileOf({ executors: cur }).executors;
  const storedRaw = (cle: string): unknown =>
    estDict(cur) && Object.hasOwn(cur, cle) ? cur[cle] : undefined;
  const settings = readExecutorSettings(nouveau);
  const askedUser = Object.hasOwn(nouveau, "exec_user") ? nouveau["exec_user"] : stored.exec_user;
  // A blank value is the default user; a value that is not text can never match UID:GID.
  const execUser =
    askedUser === null || askedUser === ""
      ? "10001:10001"
      : typeof askedUser === "string"
        ? askedUser.trim()
        : "";
  if (!EXEC_USER_RE.test(execUser))
    throw new HttpError(400, "exec_user must be in the UID:GID format (e.g. 10001:10001)");
  const brutSudo = Object.hasOwn(nouveau, "allow_sudo") ? nouveau["allow_sudo"] : stored.allow_sudo;
  if (typeof brutSudo !== "boolean") throw new HttpError(400, "allow_sudo must be true or false");
  const sudo = brutSudo;
  if (!sudo && /^0+:/u.test(execUser))
    throw new HttpError(400, "root exec_user refused: sudo is not allowed in sandboxes");
  const keepRuntime = !Object.hasOwn(nouveau, "runtime") && stored.runtime === UNREADABLE;
  const askedRuntime = Object.hasOwn(nouveau, "runtime")
    ? nouveau["runtime"]
    : stored.runtime === UNREADABLE
      ? ""
      : stored.runtime;
  if (askedRuntime !== null && typeof askedRuntime !== "string")
    throw new HttpError(400, "invalid runtime (letters, digits, . _ - only)");
  const runtime = safeSlice((askedRuntime ?? "").trim(), 0, 64);
  if (stored.runtime === UNREADABLE && !keepRuntime && runtime === "")
    throw new HttpError(400, "invalid runtime (letters, digits, . _ - only)");
  if (runtime && !RUNTIME_RE.test(runtime))
    throw new HttpError(400, "invalid runtime (letters, digits, . _ - only)");
  const keepExtra = !Object.hasOwn(nouveau, "extra_run_args") && stored.extra_run_args === UNREADABLE;
  const brutsExtra = Object.hasOwn(nouveau, "extra_run_args")
    ? nouveau["extra_run_args"]
    : stored.extra_run_args === UNREADABLE
      ? []
      : stored.extra_run_args;
  if (!Array.isArray(brutsExtra)) throw new HttpError(400, "extra_run_args must be a list of strings");
  const unreadableOptions = stored.extra_run_args === UNREADABLE && !keepExtra;
  const extra: string[] = [];
  for (const x of brutsExtra) {
    if (typeof x !== "string") throw new HttpError(400, "extra_run_args must be a list of strings");
    const s = x.trim();
    if (!s) continue;
    if (s.length > 200 || s.includes("\n") || s.includes("\r"))
      throw new HttpError(400, "extra_run_args: an argument exceeds 200 characters or spans several lines");
    extra.push(s);
  }
  if (unreadableOptions && extra.length === 0)
    throw new HttpError(400, "extra_run_args must be a list of strings");
  if (extra.length > 32) throw new HttpError(400, "extra_run_args: too many arguments (max 32)");
  const refuses = allowedRunArgs(extra).refused;
  if (refuses.length > 0) throw new HttpError(400, `extra_run_args refused: ${refuses.join(", ")}`);
  const limites: Record<string, number> = { ...settings.limits };
  const assainie: Dict = {
    limits: limites,
    force_user_docker: settings.force_user_docker,
    idle_kill_hours: settings.idle_kill_hours,
    exec_user: execUser,
    runtime,
    extra_run_args: extra,
    allow_sudo: sudo,
    network_profiles: profils,
  };
  // A stored value the sandbox cannot read is written back as stored when the request does not name the key.
  if (keepRuntime) assainie["runtime"] = storedRaw("runtime");
  if (keepExtra) assainie["extra_run_args"] = storedRaw("extra_run_args");
  const jobs = nouveau["jobs"] ?? null;
  if (jobs !== null) assainie["jobs"] = assainirReglagesJobs(jobs);
  else if (estDict(storedRaw("jobs"))) assainie["jobs"] = reglagesJobsDepuis(stored.jobs);
  const disque = nouveau["disk"] ?? null;
  if (disque !== null) assainie["disk"] = assainirSeuilsDisque(disque);
  else if (estDict(storedRaw("disk"))) assainie["disk"] = diskThresholdsFrom(stored.disk);
  const image = effectiveImage(stored.image);
  if (image !== DEFAULT_IMAGE) assainie["image"] = image;
  for (const [cle, bas, haut] of BORNES) {
    const v = limites[cle] ?? 0;
    if (v < bas || v > haut) throw new HttpError(400, `${cle} must be between ${bas} and ${haut}`);
  }
  return assainie;
}

// ── Containers of the accounts (listed by the tool host) ─────────────────────────────

/** Running containers (listed by the tool host) whose options version (`elpis.spec`) or hardening (`elpis.durci`) no longer match the settings: recreated at their next use; any error → `[]`. */
export async function conteneursPerimes(acteur: Acteur | undefined, sudo: boolean): Promise<Dict[]> {
  try {
    const releve = await appelerConsole(acteur, "GET", "/api/internal/sandboxes/running", { delaiS: 30 });
    return (runningContainerRows(releve) ?? []).flatMap(([container = "", id = "", name, spec, durci]) => {
      const uid = labelUserId(id);
      if (uid === null || (spec === RUN_SPEC && durci === (sudo ? "0" : "1"))) return [];
      return [{ user_id: uid, username: name || null, container }];
    });
  } catch (e) {
    warnThrottled("[admin] stale sandbox containers not listed", e);
    return [];
  }
}

/** Accounts and the network profile of their sandbox (`profilDe`, that of the containers) with its origin: imposed, chosen, otherwise the isolated profile, which is also the fallback for a profile that no longer exists. */
export function comptesDesProfils(
  comptes: readonly { id: number; username: string; reglages: StoredSettings }[],
  profils: readonly { id: string }[],
  profilDe: (reglages: StoredSettings) => string,
): Dict[] {
  return comptes.map((c) => {
    const voulu = profilDe(c.reglages);
    const connu = profils.some((p) => p.id === voulu);
    let origine = "default";
    if (connu && c.reglages.forced_network_profile_id.trim()) origine = "forced";
    else if (connu && c.reglages.network_profile_id.trim()) origine = "chosen";
    return { user_id: c.id, username: c.username, profile_id: connu ? voulu : "isolated", origin: origine };
  });
}

/** `GET /api/admin/executors/healthcheck`: daemon, loaded image and archive on disk as reported by the tool host, plus the load state of the process; unreachable host: daemon taken as absent. */
export async function controleSante(acteur: Acteur | undefined, image: string): Promise<Dict> {
  let r: unknown;
  try {
    r = await appelerConsole(
      acteur,
      "GET",
      `/api/internal/sandboxes/health?image=${encodeURIComponent(image)}`,
      {
        delaiS: 30,
      },
    );
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return { daemon_ok: false, error: e.message, hint: INDICE_HOTE };
  }
  if (!estDict(r)) throw new Error("unreadable host reply");
  return r["daemon_ok"] === true ? { ...r, image_load_state: { ...ETAT_CHARGEMENT_IMAGE } } : r;
}

/** `GET /api/admin/sandbox/containers`: containers labelled `elpis.user_id` listed by the tool host; 502 if `docker ps` fails. */
export async function listerConteneurs(acteur: Acteur | undefined): Promise<Dict> {
  const r = await appelerConsole(acteur, "GET", "/api/internal/sandboxes/containers", { delaiS: 120 });
  if (!estDict(r)) throw new Error("unreadable host reply");
  return r;
}

// ── Life cycle: stop, destruction, GC ──────────────────────────────────

/** Stop or destruction of the account's container (suspended account included) by the tool host of the listing (the one that listed it), under its life-cycle lock. */
export async function actionConteneur(compte: Acteur, action: "stop" | "destroy"): Promise<void> {
  await appelerConsole(undefined, "POST", `/api/internal/sandboxes/${action}`, {
    delaiS: 150,
    compte,
    tolererSuspension: true,
  });
}

/** `gc_idle_containers`: the tool host stops the containers whose `/work` has been idle for `idle_kill_hours`; returns their names, `[]` if the host does not answer. */
export async function gcIdleContainers(acteur: Acteur | undefined, idleKillHours: number): Promise<string[]> {
  if (idleKillHours * 3600 <= 0) return [];
  try {
    const r = await appelerConsole(
      acteur,
      "POST",
      `/api/internal/sandboxes/gc?idle_kill_hours=${encodeURIComponent(String(idleKillHours))}`,
      { delaiS: 330 },
    );
    return stoppedContainerNames(r);
  } catch (e) {
    if (e instanceof HttpError) return [];
    throw e;
  }
}
