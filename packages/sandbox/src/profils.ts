// SPDX-License-Identifier: MIT
/** packages/sandbox/src/profils.ts — network profiles of the sandbox read from config.json and checked again at each read, and the one an account gets. */
import { createHash } from "node:crypto";

import {
  adresseIpOuNul,
  canonicalJson,
  journalDe,
  parseNetwork,
  texteIp,
  warnThrottled,
  safeSlice,
  trimEndChars,
  trimWhiteSpace,
} from "@elpis/common";
import { configFile, UNREADABLE } from "@elpis/config";
import type { ExecutorsSection, NetworkProfileEntry } from "@elpis/config";

import { pinnedAddressesSchema } from "./docker-inspect-schema";
import { allowedRunArgs } from "./run-options";

/** Console rules (POST /api/admin/executors); `[a-zA-Z]` keeps the ASCII case-insensitive match. */
export const PROFILE_ID_RE = /^[a-z0-9_-]+$/u;
export const DOMAIN_RE =
  /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/u;

const NETWORK_MODES = ["none", "bridge", "allowlist_ip"] as const;
const isNetworkMode = (v: string): v is ProfilReseau["mode"] =>
  (NETWORK_MODES as readonly string[]).includes(v);

/** Règle Git d'un profil : tous les dépôts (`all`), ceux des serveurs choisis par l'administrateur (`servers`), ceux que couvrent les comptes Git du compte (`accounts`). */
export const ACCES_GIT = ["all", "servers", "accounts"] as const;
export type AccesGit = (typeof ACCES_GIT)[number];
const isGitAccess = (v: string): v is AccesGit => (ACCES_GIT as readonly string[]).includes(v);
const SEGMENT_GIT = /^[A-Za-z0-9._~-]+$/u;
const HOTE_GIT =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[1-9][0-9]{0,4})?$/u;

/** Serveur Git saisi par l'administrateur, en forme : `hôte[:port]` (tout le serveur) ou `hôte[:port]/organisation[/…]`, hôte sans la casse et chemin tel quel, `.git` et barres des bords retirés ; `null` s'il ne se lit pas. */
export function serveurGitCanonique(texte: string): string | null {
  let t = trimWhiteSpace(texte).replace(/^https?:\/\//iu, "");
  t = trimEndChars(t, "/");
  if (t.toLowerCase().endsWith(".git")) t = t.slice(0, -4);
  const [brutHote = "", ...segments] = t.split("/");
  const hote = brutHote.toLowerCase();
  const port = /:([0-9]+)$/u.exec(hote)?.[1];
  if (!HOTE_GIT.test(hote) || (port !== undefined && Number(port) > 65535)) return null;
  if (segments.some((x) => !SEGMENT_GIT.test(x) || x === "." || x === "..")) return null;
  return [hote, ...segments].join("/");
}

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
  /** Protections d'un profil ouvert (`bridge`) : métadonnées du cloud, réseau local, machine hôte refusés ; sans effet dans les autres modes. */
  block_metadata: boolean;
  block_lan: boolean;
  block_host: boolean;
  /** Dépôts que joint le relais Git pour les bacs du profil, quel que soit son mode ; `git_servers` : serveurs en forme (`serveurGitCanonique`). */
  git_access: AccesGit;
  git_servers: string[];
}

/** `SandboxAdminConfig`, sans l'image (inutile à main). */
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
  /** `sudo` permis dans les bacs dont le réseau n'est pas filtré (root dans le conteneur) ; vrai par défaut, faux : tous les bacs durcis. */
  allow_sudo: boolean;
  /** Isolation keys of config.json that could not be read: no container is created while one is listed. */
  unreadableKeys: readonly string[];
}

export type Avertir = (message: string) => void;

const signales = new Set<string>();

/** `_signaler_une_fois` : un même avertissement n'est journalisé qu'une fois par processus. */
export function signalerUneFois(message: string): void {
  if (signales.has(message)) return;
  signales.add(message);
  journalDe("sandbox").warn(message);
}

/** Pour les tests : avertissements de nouveau journalisables. */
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

/** Adresse ou réseau IPv4 en forme canonique (`a.b.c.d` ou `a.b.c.d/n`, bits d'hôte effacés) ; `null` pour toute autre saisie, IPv6 comprise : le filtre du conteneur est IPv4. */
export function ipv4Canonique(texte: string): string | null {
  const r = parseNetwork(trimWhiteSpace(texte));
  if (r === null || r.version !== 4) return null;
  let prefixe = 0;
  for (let m = r.masque; m > 0n; m >>= 1n) prefixe += Number(m & 1n);
  const adresse = texteIp({ version: 4, valeur: r.adresse, zone: null });
  return prefixe === 32 ? adresse : `${adresse}/${prefixe}`;
}

/** Résolveur DNS d'un profil : une adresse IPv4 seule, rendue en forme canonique ; `null` sinon. */
export function resolveurValide(texte: string): string | null {
  const a = adresseIpOuNul(trimWhiteSpace(texte));
  return a !== null && a.version === 4 && a.zone === null ? texteIp(a) : null;
}

/** Entries of an address list of profile `id` that `valid` reads, in canonical form; the others are warned and left out (config.json edited by hand). */
function addresses(
  texts: readonly string[],
  id: string,
  key: "ips" | "dns",
  valid: (s: string) => string | null,
  warn: Avertir,
): string[] {
  const out: string[] = [];
  for (const text of texts.map((x) => trimWhiteSpace(x)).filter((x) => x !== "")) {
    const v = valid(text);
    if (v !== null) out.push(v);
    else
      warn(`network profile ${JSON.stringify(id)}: ${key} ${JSON.stringify(text)} ignored (IPv4 expected)`);
  }
  return out;
}

/** Domains that follow the console's rule, in lower case without trailing dots; the others are warned. */
function validDomains(texts: readonly string[], id: string, warn: Avertir): string[] {
  const out: string[] = [];
  for (const text of texts) {
    const dom = trimEndChars(trimWhiteSpace(text).toLowerCase(), ".");
    if (dom && DOMAIN_RE.test(dom)) out.push(dom);
    else if (dom)
      warn(`network profile ${JSON.stringify(id)}: domain ${JSON.stringify(dom)} ignored (invalid)`);
  }
  return out;
}

/** Git rule of a profile: an access other than the three reaches the listed servers only (warned); a server that does not read is warned and left out. */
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
    const v = serveurGitCanonique(text);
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
    ips: entry.ips.length > 0,
    domains: entry.domains.length > 0,
    dns: entry.dns.length > 0,
    ports: entry.ports.length > 0,
    block_metadata: entry.block_metadata,
    block_lan: entry.block_lan,
    block_host: entry.block_host,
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

/** The profile an entry describes, its identifier checked and its lists filtered (the fallback profile keeps its built-in network); a name that is blank or not text gives way to the id; `null` (warned) when the entry has no id or no name, or an invalid id. */
export function networkProfileFrom(
  entry: NetworkProfileEntry,
  warn: Avertir = signalerUneFois,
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
  // Ports asked and none valid: a closed profile, rather than one open on every port.
  const closed = entry.ports.length > 0 && ports.length === 0;
  if (closed) warn(`network profile ${JSON.stringify(id)}: no valid port, no destination kept`);
  return {
    id,
    name,
    mode,
    ips: closed ? [] : addresses(entry.ips, id, "ips", ipv4Canonique, warn),
    description: safeSlice(entry.description, 0, 200),
    domains: closed ? [] : validDomains(entry.domains, id, warn),
    ports,
    dns: addresses(entry.dns, id, "dns", resolveurValide, warn),
    block_metadata: entry.block_metadata,
    block_lan: entry.block_lan,
    block_host: entry.block_host,
    ...gitRuleFrom(entry, id, warn),
  };
}

/** Options `docker run` de l'administrateur : celles hors de la liste permise sont retirées et signalées (config.json édité à la main). */
function optionsPermises(args: readonly string[], avertir: Avertir): string[] {
  const { allowed, refused } = allowedRunArgs(args.filter((x) => trimWhiteSpace(x) !== ""));
  for (const r of refused) avertir(`executors.extra_run_args: ${r} ignored`);
  return allowed;
}

/** `uid:gid` numérique des commandes du compte ; toute autre forme, ou root quand sudo est refusé, revient à l'utilisateur de l'image avec un avertissement. */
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

/** Profile migrated from a section without profiles (`network_mode`, `network_allowlist`). */
function legacyProfile(s: ExecutorsSection, warn: Avertir): ProfilReseau {
  return {
    id: "legacy",
    name: "Migrated profile (legacy)",
    mode: isNetworkMode(s.network_mode) ? s.network_mode : "none",
    ips: addresses(s.network_allowlist, "legacy", "ips", ipv4Canonique, warn),
    description: "Migrated from the former configuration.",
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

/** `SandboxAdminConfig.from_dict` : profils invalides ignorés et signalés, migration legacy, « isolated » toujours présent. */
export function configBacDepuis(s: ExecutorsSection, avertir: Avertir = signalerUneFois): ConfigBac {
  const profils = s.network_profiles.flatMap((e) => networkProfileFrom(e, avertir) ?? []);
  if (profils.length === 0 && (s.network_mode !== "" || s.network_allowlist.length > 0))
    profils.push(legacyProfile(s, avertir));
  if (profils.length === 0) profils.push(profilIsole());
  else if (!profils.some((p) => p.id === FALLBACK_PROFILE_ID)) profils.unshift(profilIsole());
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

/** `get_profile` : le profil demandé, sinon « isolated » lui-même. */
export function profilParId(config: ConfigBac, id: string): ProfilReseau {
  return (
    config.network_profiles.find((p) => p.id === id) ??
    config.network_profiles.find((p) => p.id === FALLBACK_PROFILE_ID) ??
    profilIsole()
  );
}

/** `load_admin_config` : section `executors` de config.json, relue à chaud. */
export function chargerConfigBac(avertir: Avertir = signalerUneFois): ConfigBac {
  return configBacDepuis(configFile().executors, avertir);
}

/** Label text is ASCII by construction (domain regex, IPv4 text, ports, fixed modes); anything else would change the hash and recreate every container, so it is refused. */
export function asciiLabelText(text: string): string {
  if (/[^\x20-\x7e]/u.test(text)) throw new RangeError("sandbox label text holds a non-ASCII character");
  return text;
}

/** `elpis.resolved` : adresses épinglées à la création pour chaque domaine résolu d'un profil en liste blanche (JSON compact, trié). */
export function etiquetteDomaines(resolus: Readonly<Record<string, readonly string[]>>): string {
  const tries: Record<string, string[]> = {};
  for (const dom of Object.keys(resolus).sort()) {
    const ips = [...(resolus[dom] ?? [])].sort();
    if (ips.length > 0) tries[dom] = ips;
  }
  return asciiLabelText(canonicalJson(tries));
}

/** Adresses épinglées lues sur l'étiquette `elpis.resolved` ; absente ou illisible : `null`. */
export function domainesEpingles(etiquette: string): Record<string, string[]> | null {
  let v: unknown;
  try {
    v = JSON.parse(etiquette);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    if (etiquette !== "") warnThrottled("[sandbox] pinned addresses label unreadable", e);
    return null;
  }
  const r = pinnedAddressesSchema.safeParse(v);
  if (!r.success)
    journalDe("sandbox").debug("[sandbox] pinned addresses label is not a table of address lists");
  return r.success ? r.data : null;
}

/** Domaines à présent rendus dont aucune adresse n'est épinglée dans le conteneur (recréation utile) ; un domaine sans réponse (`null`) ou irrésoluble (`[]`) n'y entre pas. */
export function domainesPerimes(
  epingles: Readonly<Record<string, readonly string[]>>,
  actuels: Readonly<Record<string, readonly string[] | null>>,
): string[] {
  return Object.entries(actuels)
    .filter(
      ([dom, ips]) => ips !== null && ips.length > 0 && !ips.some((ip) => (epingles[dom] ?? []).includes(ip)),
    )
    .map(([dom]) => dom);
}

/** Protections appliquées d'un profil : celles cochées d'un profil ouvert, aucune dans les autres modes. */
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

/** `netcfg_hash` : empreinte stable (12 hex) de la config réseau d'un profil (étiquette `elpis.netcfg`) ; les protections n'y entrent que cochées (profils d'avant inchangés). */
export function netcfgHash(p: ProfilReseau): string {
  const tries = (l: readonly string[]): string[] => [...l].sort();
  const protections = protectionsDe(p);
  const charge = asciiLabelText(
    canonicalJson({
      mode: p.mode,
      ips: tries(p.ips),
      domains: tries(p.domains),
      ports: [...p.ports].sort((a, b) => a - b),
      dns: tries(p.dns),
      ...(protections.length > 0 ? { blocks: protections } : {}),
    }),
  );
  return createHash("sha256").update(charge, "utf8").digest("hex").slice(0, 12);
}

/** Étiquette `elpis.netcfg` d'un conteneur : empreinte du profil, suivie pour un profil protégé de celle des plages refusées posées dans le conteneur (adresses de la machine comprises). */
export function etiquetteNetcfg(p: ProfilReseau, refusees: readonly string[]): string {
  if (protectionsDe(p).length === 0) return netcfgHash(p);
  const plages = createHash("sha256").update(refusees.join(" "), "utf8").digest("hex").slice(0, 12);
  return `${netcfgHash(p)}-${plages}`;
}
