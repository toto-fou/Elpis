// SPDX-License-Identifier: MIT
/** apps/core/src/admin/executeurs.ts — sandbox settings seen and validated by the console, containers of the accounts listed by the tool host. */
import { getAllUsersWithGroups } from "@elpis/auth";
import {
  bareIp,
  dansReseau,
  estDict,
  HttpError,
  parseNetworks,
  safeSlice,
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
  effectiveImage,
  gitRuleFrom,
  groupAddress,
  networkGroupsOf,
  PROFILE_ID_RE,
  resolveurValide,
  RUN_SPEC,
} from "@elpis/sandbox/shared";
import { gitServerOf } from "@elpis/common/repo-url";
import { configFileOf, UNREADABLE } from "@elpis/config";
import type { ExecutorsSection, NetworkGroupEntry, NetworkProfileEntry } from "@elpis/config";
import { rulesOf } from "@elpis/contracts";
import type { CompteProfilReseau, ReglagesJobs } from "@elpis/contracts";
import type { Base } from "@elpis/db";

import { everyRule, imposedNetwork, networkProfileId } from "../accounts/rights";
import { t } from "../language";
import { assainirReglagesJobs, reglagesJobsDepuis } from "../jobs/reglages";
import {
  readExecutorSettings,
  readGroups,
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
const INDICE_HOTE = "Check that the tool host is running.";

/** `NetworkProfile.to_dict()` of the default profile ("isolated"). */
function profilIsoleDict(): Dict {
  return {
    id: "isolated",
    name: "Fully isolated",
    mode: "none",
    groups: [],
    description: "No network access. Highest security.",
    ports: [],
    dns: [],
  };
}

const SILENT = (): void => undefined;

/** A group entry as the console shows it, its addresses in the form they are saved in. */
function groupForConsole({ id, name, addresses }: NetworkGroupEntry): Dict {
  return {
    id,
    name: name === UNREADABLE ? id : name,
    addresses: addresses.map((x) => groupAddress(x)?.value ?? x),
  };
}

/** A profile entry as the console shows it: the forms the config schema reads (protections as the sandbox reads them, Git rule as applied); without a network, no group is linked, and the built-in isolated profile never has one. */
function profileForConsole(entry: NetworkProfileEntry): Dict {
  const isIsolated = entry.id === "isolated";
  const mode = isIsolated || !MODES.includes(entry.mode) ? "none" : entry.mode;
  return {
    id: entry.id,
    name: entry.name === UNREADABLE ? entry.id : entry.name,
    mode,
    groups: mode === "none" ? [] : [...entry.groups],
    description: entry.description,
    ports: isIsolated ? [] : [...entry.ports],
    dns: isIsolated ? [] : [...entry.dns],
    block_metadata: !isIsolated && entry.block_metadata,
    block_lan: !isIsolated && entry.block_lan,
    block_host: !isIsolated && entry.block_host,
    ...gitRuleFrom(entry, entry.id, SILENT),
  };
}

/** `GET /api/admin/executors`: the executors settings as the sandbox reads them (`section` and `jobs` are the typed readings of config.json), and the effective image. */
export function vueExecuteurs(section: ExecutorsSection, jobs: ReglagesJobs): Dict {
  const applied = configBacDepuis(section, SILENT);
  const network = networkGroupsOf(section, SILENT);
  const profils = network.profiles.map(profileForConsole);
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
      network_groups: network.groups.map(groupForConsole),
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

/** Address of a group in the form it is saved in; one that opens more than it seems is saved with a warning. */
function checkedAddress(text: string, group: string, warnings: string[]): string {
  const address = groupAddress(text);
  if (address === null)
    throw new HttpError(
      400,
      `Group ${group}: invalid address ${JSON.stringify(text)} (site name, IPv4 address or IPv4 network)`,
    );
  const ip = bareIp(address.value);
  if (address.value === "0.0.0.0/0")
    warnings.push(t("server:sandbox_warning.whole_internet", { group, address: address.value }));
  else if (ip !== null && METADATA.some((r) => dansReseau(ip, r)))
    warnings.push(t("server:sandbox_warning.metadata", { group, address: address.value }));
  return address.value;
}

/** Groups of a `POST /api/admin/executors`, checked, with warnings that do not block; `null` when the body does not name them. */
export function checkedGroups(body: Dict, warnings: string[]): Dict[] | null {
  const groups = readGroups(body);
  if (groups !== null && groups.length > 40) throw new HttpError(400, "Too many groups (max 40)");
  const seen = new Set<string>();
  return (
    groups?.map((g) => {
      const id = safeSlice(g.id, 0, 32);
      const name = safeSlice(g.name, 0, 60);
      const named = JSON.stringify(name || id);
      if (!id || !name) throw new HttpError(400, `Group ${named}: missing id or name`);
      if (!PROFILE_ID_RE.test(id)) throw new HttpError(400, `invalid group id: ${JSON.stringify(id)}`);
      if (seen.has(id)) throw new HttpError(400, `duplicate group id: ${JSON.stringify(id)}`);
      seen.add(id);
      const addresses = [...new Set(g.addresses.map((x) => checkedAddress(x, named, warnings)))];
      if (addresses.length > 100) throw new HttpError(400, `Group ${named}: too many addresses (max 100)`);
      return { id, name, addresses };
    }) ?? null
  );
}

/** Ports and resolvers of a profile, checked, with their limits. */
function portsAndResolvers(
  pid: string,
  { ports: written, dns }: ProfileBody,
): { ports: number[]; dns: string[] } {
  const p = JSON.stringify(pid);
  const ports: number[] = [];
  for (const x of (written ?? []).filter((x) => typeof x !== "string" || x.trim() !== "")) {
    const port = wholeNumber(x);
    if (port === undefined) throw new HttpError(400, `Profile ${p}: invalid port ${JSON.stringify(x)}`);
    if (!(port >= 1 && port <= 65535))
      throw new HttpError(400, `Profile ${p}: port out of range ${String(port)}`);
    ports.push(port);
  }
  if (ports.length > 32) throw new HttpError(400, `Profile ${p}: too many ports (max 32)`);
  const resolvers = dns.map((ip) => {
    const v = resolveurValide(ip);
    if (v === null)
      throw new HttpError(400, `Profile ${p}: invalid DNS resolver ${JSON.stringify(ip)} (IPv4 expected)`);
    return v;
  });
  if (resolvers.length > 4) throw new HttpError(400, `Profile ${p}: too many resolvers (max 4)`);
  return { ports, dns: resolvers };
}

/** Git rule of a profile sent by the console: `git_access` among the four (absent or `null`: none, as when read), servers as a list in their form, 32 at most, kept under another rule. */
function regleGitSaisie(pid: string, p: ProfileBody): Dict {
  const acces = p.git_access ?? "none";
  if (typeof acces !== "string" || !(ACCES_GIT as readonly string[]).includes(acces))
    throw new HttpError(400, `Profile ${JSON.stringify(pid)}: invalid git_access (${ACCES_GIT.join(", ")})`);
  const serveurs: string[] = [];
  for (const brut of p.git_servers) {
    const v = gitServerOf(brut);
    if (v === null)
      throw new HttpError(
        400,
        `Profile ${JSON.stringify(pid)}: invalid Git server ${JSON.stringify(brut)} (host[:port] or host/organization)`,
      );
    if (!serveurs.includes(v)) serveurs.push(v);
  }
  if (serveurs.length > 32)
    throw new HttpError(400, `Profile ${JSON.stringify(pid)}: too many Git servers (max 32)`);
  return { git_access: acces, git_servers: serveurs };
}

type CheckedProfile = Dict & { readonly id: string; readonly groups: readonly string[] };

/** Network profiles of a `POST /api/admin/executors`: validated, "isolated" re-anchored on "none", non-blocking warnings. */
export function profilsAssainis(nouveau: Dict, avertissements: string[]): CheckedProfile[] {
  const sortie: CheckedProfile[] = [];
  const vus = new Set<string>();
  for (const [index, entry] of readProfileEntries(nouveau).entries()) {
    if (!estDict(entry)) continue;
    const head = readProfileHead(entry, index);
    const pid = safeSlice(head.id, 0, 32);
    const nom = safeSlice(head.name, 0, 60);
    if (!pid || !nom) throw new HttpError(400, `Profile ${JSON.stringify(pid || nom)}: missing id or name`);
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
    const groups = mode === "none" ? [] : [...new Set(p.groups.map((g) => safeSlice(g, 0, 32)))];
    if (mode === "allowlist_ip" && groups.length === 0)
      throw new HttpError(400, `Profile ${JSON.stringify(pid)}: allowlist_ip without a group`);
    // Only an open profile has protections.
    const protections =
      mode === "bridge"
        ? { block_metadata: p.block_metadata, block_lan: p.block_lan, block_host: p.block_host }
        : {};
    sortie.push({
      id: pid,
      name: nom,
      mode,
      groups,
      ...(pid === "isolated" ? { ports: [], dns: [] } : portsAndResolvers(pid, p)),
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

/** Rest of the validation, against the current `executors` section (`cur`): an advanced field missing from the POST is kept, and so are the groups (`null`) and the third-party image. */
export function configAssainie(
  nouveau: Dict,
  cur: unknown,
  profils: readonly CheckedProfile[],
  groupes: readonly Dict[] | null = null,
): Dict {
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
  const known = new Set((groupes ?? stored.network_groups).map((g) => g.id));
  for (const { id, groups } of profils)
    for (const g of groups)
      if (!known.has(g))
        throw new HttpError(400, `Profile ${JSON.stringify(id)}: unknown group ${JSON.stringify(g)}`);
  const limites: Record<string, number> = { ...settings.limits };
  const assainie: Dict = {
    limits: limites,
    force_user_docker: settings.force_user_docker,
    idle_kill_hours: settings.idle_kill_hours,
    exec_user: execUser,
    runtime,
    extra_run_args: extra,
    allow_sudo: sudo,
    network_groups: groupes ?? storedRaw("network_groups") ?? [],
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

/** The network profile of the sandbox of each account and where it comes from: its rules, its own choice, else the isolated profile; an account whose profile is gone is listed there, apart. */
export async function profileAccounts(
  base: Base,
  profiles: readonly { id: string }[],
): Promise<CompteProfilReseau[]> {
  const rules = await everyRule(base);
  return (await getAllUsersWithGroups(base)).map((account) => {
    const reach = rulesOf(rules, account);
    const chosen = account.settings.network_profile_id;
    const wanted = networkProfileId(reach, chosen);
    const known = profiles.some((profile) => profile.id === wanted);
    const origin = imposedNetwork(reach) ? "forced" : chosen.trim() ? "chosen" : "default";
    return {
      user_id: account.id,
      username: account.username,
      profile_id: known ? wanted : "isolated",
      origin: known ? origin : "gone",
    };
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
