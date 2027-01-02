// SPDX-License-Identifier: MIT
/** packages/sandbox/src/profils.ts — network profiles of the sandbox read from config.json and checked again at each read, and the one an account gets. */
import {
  adresseIpOuNul,
  journalDe,
  parseNetwork,
  texteIp,
  safeSlice,
  trimEndChars,
  trimWhiteSpace,
} from "@elpis/common";
import { gitServerOf } from "@elpis/common/repo-url";
import { configFile, deepFreeze, UNREADABLE } from "@elpis/config";
import type { ExecutorsSection, NetworkGroupEntry, NetworkProfileEntry } from "@elpis/config";

import { allowedRunArgs } from "./run-options";

/** Console rules (POST /api/admin/executors); `[a-zA-Z]` keeps the ASCII case-insensitive match. */
export const PROFILE_ID_RE = /^[a-z0-9_-]+$/u;
export const DOMAIN_RE =
  /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/u;

const NETWORK_MODES = ["none", "bridge", "allowlist_ip"] as const;
const isNetworkMode = (v: string): v is ProfilReseau["mode"] =>
  (NETWORK_MODES as readonly string[]).includes(v);

/** Git rule of a profile: every repository (`all`), those of the servers the administrator chose (`servers`), those the Git accounts of the user cover (`accounts`), none. */
export const ACCES_GIT = ["all", "servers", "accounts", "none"] as const;
export type AccesGit = (typeof ACCES_GIT)[number];
const isGitAccess = (v: string): v is AccesGit => (ACCES_GIT as readonly string[]).includes(v);
/** `resolve_network_profile_id`: the admin's forced choice, else the account's, else "isolated". */
export function resolveNetworkProfileIdFromSettings(settings: {
  readonly forced_network_profile_id: string;
  readonly network_profile_id: string;
}): string {
  return settings.forced_network_profile_id.trim() || settings.network_profile_id.trim() || "isolated";
}

/** A network profile as the sandbox applies it (`NetworkProfile.to_dict()`). */
export interface ProfilReseau {
  id: string;
  name: string;
  mode: (typeof NETWORK_MODES)[number];
  ips: string[];
  description: string;
  domains: string[];
  ports: number[];
  dns: string[];
  /** Protections of an open profile (`bridge`): cloud metadata, local network, host machine refused; no effect in the other modes. */
  block_metadata: boolean;
  block_lan: boolean;
  block_host: boolean;
  /** Repositories the Git relay reaches for the profile's sandboxes, whatever its mode; `git_servers`: servers in canonical form (`gitServerOf`). */
  git_access: AccesGit;
  git_servers: string[];
}

/** `SandboxAdminConfig`, without the image (of no use to main). */
export interface ConfigBac {
  memory_mb: number;
  cpu_quota_pct: number;
  pids_max: number;
  timeout_s: number;
  exec_user: string;
  force_user_docker: boolean;
  idle_kill_hours: number;
  network_profiles: ProfilReseau[];
  runtime: string;
  extra_run_args: string[];
  /** `sudo` allowed in the sandboxes (root in the container); true by default, false: every sandbox hardened. */
  allow_sudo: boolean;
  /** Isolation keys of config.json that could not be read: no container is created while one is listed. */
  unreadableKeys: readonly string[];
}

export type Avertir = (message: string) => void;

const signales = new Set<string>();

/** `_signaler_une_fois`: a given warning is logged only once per process. */
export function signalerUneFois(message: string): void {
  if (signales.has(message)) return;
  signales.add(message);
  journalDe("sandbox").warn(message);
}

/** For tests: warnings can be logged again. */
export function oublierSignalements(): void {
  signales.clear();
}

/** Id of the built-in profile an account falls back to; its network is the code's, never config.json's. */
const FALLBACK_PROFILE_ID = "isolated";

/** `_default_profiles()[0]`. */
function profilIsole(): ProfilReseau {
  return {
    id: FALLBACK_PROFILE_ID,
    name: "Fully isolated",
    mode: "none",
    ips: [],
    description: "No network access. Highest security.",
    domains: [],
    ports: [],
    dns: [],
    block_metadata: false,
    block_lan: false,
    block_host: false,
    git_access: "all",
    git_servers: [],
  };
}

/** Nothing outside, the Git relay included: account or profile unknown, account refused, or core silent for too long. */
export function closedProfile(): ProfilReseau {
  return { ...profilIsole(), git_access: "servers" };
}

/** IPv4 address or network in canonical form (`a.b.c.d` or `a.b.c.d/n`, host bits cleared); `null` for any other input, IPv6 included: the sandboxes go out over IPv4. */
export function ipv4Canonique(texte: string): string | null {
  const r = parseNetwork(trimWhiteSpace(texte));
  if (r === null || r.version !== 4) return null;
  const prefixe = Math.clz32(~Number(r.masque));
  const adresse = texteIp({ version: 4, valeur: r.adresse, zone: null });
  return prefixe === 32 ? adresse : `${adresse}/${prefixe}`;
}

/** DNS resolver of a profile: a single IPv4 address, returned in canonical form; `null` otherwise. */
export function resolveurValide(texte: string): string | null {
  const a = adresseIpOuNul(trimWhiteSpace(texte));
  return a !== null && a.version === 4 && a.zone === null ? texteIp(a) : null;
}

/** Resolvers of profile `id` in canonical form; the others are warned and left out (config.json edited by hand). */
function resolvers(texts: readonly string[], id: string, warn: Avertir): string[] {
  const out: string[] = [];
  for (const text of texts.map((x) => trimWhiteSpace(x)).filter((x) => x !== "")) {
    const v = resolveurValide(text);
    if (v !== null) out.push(v);
    else warn(`network profile ${JSON.stringify(id)}: dns ${JSON.stringify(text)} ignored (IPv4 expected)`);
  }
  return out;
}

/** Sites and IPv4 addresses, as the rules read them. */
type Destinations = Pick<ProfilReseau, "domains" | "ips">;

/** An address of a group in the form the rules read, with its list; `null` when it is neither a site nor IPv4, a name that ends with a number included (an address written wrong). */
export function groupAddress(
  text: string,
): { readonly list: keyof Destinations; readonly value: string } | null {
  const ip = ipv4Canonique(text);
  if (ip !== null) return { list: "ips", value: ip };
  const site = trimEndChars(trimWhiteSpace(text).toLowerCase(), ".");
  return DOMAIN_RE.test(site) && !/\.\d+$/u.test(site) ? { list: "domains", value: site } : null;
}

/** Destinations of a group; an address that does not read is warned and left out. */
function destinations(texts: readonly string[], group: string, warn: Avertir): Destinations {
  const out: Destinations = { domains: [], ips: [] };
  for (const text of texts) {
    const address = groupAddress(text);
    if (address !== null) out[address.list].push(address.value);
    else if (trimWhiteSpace(text) !== "")
      warn(`network group ${JSON.stringify(group)}: ${JSON.stringify(text)} ignored (site or IPv4 expected)`);
  }
  return out;
}

/** Groups and profiles of a section; the lists of a profile saved before the groups (`domains`, `ips`) make a group that carries its name. Read until 0.6.0: the console saves groups. */
export function networkGroupsOf(
  s: Pick<ExecutorsSection, "network_groups" | "network_profiles">,
  warn: Avertir = signalerUneFois,
): { groups: NetworkGroupEntry[]; profiles: NetworkProfileEntry[] } {
  const groups = [...s.network_groups];
  const profiles = s.network_profiles.map((p) => {
    const addresses = [...p.domains, ...p.ips];
    if (p.mode !== "allowlist_ip" || p.id === FALLBACK_PROFILE_ID || addresses.length === 0) return p;
    warn(
      `config.json › executors.network_profiles: domains and ips of ${JSON.stringify(p.id)} are read until 0.6.0 only; the next save of a Sandbox page of the console makes a group of them`,
    );
    let id = safeSlice(p.id, 0, 32);
    for (let n = 2; groups.some((g) => g.id === id); n++) id = `${safeSlice(p.id, 0, 28)}_${n}`;
    groups.push({ id, name: p.name, addresses });
    return { ...p, domains: [], ips: [], groups: [...p.groups, id] };
  });
  return { groups, profiles };
}

/** Git rule of a profile: an access that is not known reaches the listed servers only (warned); a server that does not read is warned and left out. */
export function gitRuleFrom(
  entry: Pick<NetworkProfileEntry, "git_access" | "git_servers">,
  id: string,
  warn: Avertir,
): Pick<ProfilReseau, "git_access" | "git_servers"> {
  let access: AccesGit = "servers";
  if (isGitAccess(entry.git_access)) access = entry.git_access;
  else
    warn(
      `network profile ${JSON.stringify(id)}: git_access ${JSON.stringify(entry.git_access)} unreadable, listed servers only`,
    );
  const servers: string[] = [];
  for (const text of entry.git_servers.map((x) => trimWhiteSpace(x)).filter((x) => x !== "")) {
    const v = gitServerOf(text);
    if (v !== null) servers.push(v);
    else
      warn(
        `network profile ${JSON.stringify(id)}: Git server ${JSON.stringify(text)} ignored (host[:port][/organization] expected)`,
      );
  }
  return { git_access: access, git_servers: servers };
}

/** The fallback profile read from its entry: name, description and Git rule as written, the built-in network whatever the entry asks (warned). */
function fallbackProfileFrom(entry: NetworkProfileEntry, name: string, warn: Avertir): ProfilReseau {
  const asked = Object.entries({
    mode: entry.mode !== "none",
    groups: entry.groups.length > 0,
    ips: entry.ips.length > 0,
    domains: entry.domains.length > 0,
    dns: entry.dns.length > 0,
    ports: entry.ports.length > 0,
  }).flatMap(([key, set]) => (set ? [key] : []));
  if (asked.length > 0)
    warn(
      `config.json › executors.network_profiles: the network of the built-in profile ${FALLBACK_PROFILE_ID} is fixed (no network), these keys of its entry are not read: ${asked.join(", ")}`,
    );
  return {
    ...profilIsole(),
    name,
    description: safeSlice(entry.description, 0, 200),
    ...gitRuleFrom(entry, FALLBACK_PROFILE_ID, warn),
  };
}

/** The profile an entry describes, with the destinations of its groups (the fallback profile keeps its built-in network); a name that is blank or not text gives way to the id; `null` (warned) when the entry has no id or no name, or an invalid id. */
function networkProfileFrom(
  entry: NetworkProfileEntry,
  groups: ReadonlyMap<string, Destinations>,
  warn: Avertir,
): ProfilReseau | null {
  const id = safeSlice(entry.id, 0, 32);
  if (id === "" || entry.name === "") {
    warn("network profile ignored: no id or no name");
    return null;
  }
  if (!PROFILE_ID_RE.test(id)) {
    warn(`network profile ignored: invalid profile id ${JSON.stringify(id)}`);
    return null;
  }
  const written = entry.name === UNREADABLE ? "" : safeSlice(trimWhiteSpace(entry.name), 0, 60);
  const name = written === "" ? id : written;
  if (id === FALLBACK_PROFILE_ID) return fallbackProfileFrom(entry, name, warn);
  let mode: ProfilReseau["mode"] = "none";
  if (isNetworkMode(entry.mode)) mode = entry.mode;
  else warn(`network profile ${JSON.stringify(id)}: unknown mode ${JSON.stringify(entry.mode)}, no network`);
  const ports = entry.ports.filter((p): p is number => p !== null && p >= 1 && p <= 65535);
  // Ports asked and none valid: no network, rather than one open on every port.
  const closed = entry.ports.length > 0 && ports.length === 0;
  if (closed) warn(`network profile ${JSON.stringify(id)}: no valid port, no network`);
  const linked = entry.groups.flatMap((group) => {
    const found = groups.get(group);
    if (found === undefined)
      warn(`network profile ${JSON.stringify(id)}: group ${JSON.stringify(group)} unknown, it opens nothing`);
    return found ?? [];
  });
  return {
    id,
    name,
    mode: closed ? "none" : mode,
    ips: [...new Set(linked.flatMap((g) => g.ips))],
    description: safeSlice(entry.description, 0, 200),
    domains: [...new Set(linked.flatMap((g) => g.domains))],
    ports,
    dns: resolvers(entry.dns, id, warn),
    block_metadata: entry.block_metadata,
    block_lan: entry.block_lan,
    block_host: entry.block_host,
    ...gitRuleFrom(entry, id, warn),
  };
}

/** Profiles of a section, each with the destinations of its groups; an entry that names no valid profile is left out (warned). */
export function networkProfilesFrom(
  s: Pick<ExecutorsSection, "network_groups" | "network_profiles">,
  warn: Avertir = signalerUneFois,
): ProfilReseau[] {
  const { groups, profiles } = networkGroupsOf(s, warn);
  const read = new Map(groups.map((g) => [g.id, destinations(g.addresses, g.id, warn)]));
  // Two groups under one id: which one a profile means cannot be told.
  for (const [i, { id }] of groups.entries())
    if (groups.findIndex((g) => g.id === id) < i && read.delete(id))
      warn(`network group ${JSON.stringify(id)} written more than once, it opens nothing`);
  return profiles.flatMap((entry) => networkProfileFrom(entry, read, warn) ?? []);
}

/** The administrator's `docker run` options: those outside the allowed list are removed and reported (config.json edited by hand). */
function optionsPermises(args: readonly string[], avertir: Avertir): string[] {
  const { allowed, refused } = allowedRunArgs(args.filter((x) => trimWhiteSpace(x) !== ""));
  for (const r of refused) avertir(`executors.extra_run_args: ${r} ignored`);
  return allowed;
}

/** Numeric `uid:gid` of the account's commands; any other form, or root when sudo is refused, falls back to the image's user with a warning. */
const EXEC_USER_RE = /^[0-9]{1,7}:[0-9]{1,7}$/u;
const EXEC_USER_DEFAUT = "10001:10001";
function execUserValide(brut: string, sudo: boolean, avertir: Avertir): string {
  const texte = trimWhiteSpace(brut);
  if (!EXEC_USER_RE.test(texte)) {
    avertir(`executors.exec_user ${JSON.stringify(texte)} ignored (numeric uid:gid expected)`);
    return EXEC_USER_DEFAUT;
  }
  if (!sudo && /^0+:/u.test(texte)) {
    avertir("executors.exec_user root ignored: sudo is refused (executors.allow_sudo)");
    return EXEC_USER_DEFAUT;
  }
  return texte;
}

/** Settings of the sandboxes: entries that do not read are left out and told, "isolated" is always there. */
export function configBacDepuis(s: ExecutorsSection, avertir: Avertir = signalerUneFois): ConfigBac {
  const profils = networkProfilesFrom(s, avertir);
  if (!profils.some((p) => p.id === FALLBACK_PROFILE_ID)) profils.unshift(profilIsole());
  return {
    memory_mb: s.limits.memory_mb,
    cpu_quota_pct: s.limits.cpu_quota_pct,
    pids_max: s.limits.pids_max,
    timeout_s: s.limits.timeout_s,
    exec_user: execUserValide(s.exec_user, s.allow_sudo, avertir),
    force_user_docker: s.force_user_docker,
    idle_kill_hours: s.idle_kill_hours,
    network_profiles: profils,
    runtime: s.runtime === UNREADABLE ? "" : trimWhiteSpace(s.runtime),
    extra_run_args: s.extra_run_args === UNREADABLE ? [] : optionsPermises(s.extra_run_args, avertir),
    allow_sudo: s.allow_sudo,
    unreadableKeys: [
      ...(s.runtime === UNREADABLE ? ["executors.runtime"] : []),
      ...(s.extra_run_args === UNREADABLE ? ["executors.extra_run_args"] : []),
    ],
  };
}

/** The one profile of this id; unknown, or written twice: closed. */
export function profilParId(config: ConfigBac, id: string): ProfilReseau {
  const [found, twin] = config.network_profiles.filter((p) => p.id === id);
  return found !== undefined && twin === undefined ? found : closedProfile();
}

let last: { readonly section: ExecutorsSection; readonly config: ConfigBac } | null = null;
/** `load_admin_config`: `executors` section of config.json, read live; the same frozen result until the file is read again. */
export function chargerConfigBac(): ConfigBac {
  const section = configFile().executors;
  if (last?.section !== section) last = { section, config: deepFreeze(configBacDepuis(section)) };
  return last.config;
}

/** Protections applied for a profile: the ticked ones of an open profile, none in the other modes. */
export function protectionsDe(
  p: Pick<ProfilReseau, "mode" | "block_metadata" | "block_lan" | "block_host">,
): ("metadata" | "lan" | "host")[] {
  if (p.mode !== "bridge") return [];
  return (
    [
      ["metadata", p.block_metadata],
      ["lan", p.block_lan],
      ["host", p.block_host],
    ] as const
  )
    .filter(([, coche]) => coche)
    .map(([nom]) => nom);
}
