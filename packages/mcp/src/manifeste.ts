// SPDX-License-Identifier: MIT
/** packages/mcp/src/manifeste.ts — manifeste `mcp.json` des serveurs d'outils : substitution, normalisation, validation, synthèse héritée, surcharges d'environnement et cache. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

import {
  comparePointsDeCode,
  urlsplit,
  urlunsplit,
  estDict,
  parseJsonNonFinite,
  reprPy,
  trimEndChars,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";

import { APP_FAMILIES, FAMILY_CATEGORY, FAMILY_NAMES, parseFamilies } from "./familles";
import {
  hostSchema,
  ENTRY_TOLERATED,
  HOST_TOLERATED,
  placementSchema,
  PLACEMENT_TOLERATED,
  prepareEntry,
  prepareHost,
  preparePlacement,
  readItem,
  SERVER_NAME_PATTERN,
  serverEntrySchema,
  showPath,
  versionSchema,
  unknownKeys,
} from "./manifest-schema";
import type { HostDescriptor, Placement, ServerEntryFields, TYPE_ALIASES } from "./manifest-schema";
import { journalDe, marquerConfiance } from "./ports";

export const BUILTIN_SENTINEL = "DEFAULT_LOCAL_PYTHON";

export const ROLE_TOOLHOST = "toolhost";
export const ROLE_APP = "app";
export const ROLE_EXTERNAL = "external";

export const TYPE_HTTP = "http";
export const TYPE_SSE = "sse";
export const TYPE_STDIO = "stdio";
export const TYPE_INPROCESS = "inprocess";
const NETWORK_TYPES = [TYPE_HTTP, TYPE_SSE];

export const IDENTITY_META = "meta";
export const IDENTITY_TOKEN = "token";

export const DEFAULT_TOOLHOST_NAME = "elpis-tools";
export const MANIFEST_VERSION = 1;

const SUBST_KINDS = ["env", "file", "python", "root"] as const;
type SubstKind = (typeof SUBST_KINDS)[number];

/** `text` with each `${kind}` and `${kind:arg}` (`arg` up to the first `}`) replaced by `replace`, left to right in one pass; past the last `}` nothing closes. */
function replacePlaceholders(
  text: string,
  replace: (kind: SubstKind, arg: string | undefined) => string,
): string {
  let out = "";
  let copied = 0;
  for (let i = text.indexOf("${"); i !== -1; i = text.indexOf("${", Math.max(i + 1, copied))) {
    const kind = SUBST_KINDS.find((k) => text.startsWith(k, i + 2));
    if (kind === undefined) continue;
    const after = i + 2 + kind.length;
    let end = after;
    let arg: string | undefined;
    if (text[after] === ":") {
      end = text.indexOf("}", after + 1);
      if (end === -1) break;
      arg = text.slice(after + 1, end);
    } else if (text[after] !== "}") continue;
    out += text.slice(copied, i) + replace(kind, arg);
    copied = end + 1;
  }
  return out + text.slice(copied);
}

/** Connection configuration of an MCP server, as the personal entries, the shared rows, the manifest entries and the built-in references produce it and the pool and the tools client consume it. Every field is optional: a producer sets what its kind of server has. */
export interface ConfigMcp {
  id?: string | number;
  name?: string;
  type?: string;
  url?: string;
  command?: string;
  /** Name of the manifest entry the configuration was built from. */
  manifest?: string;
  identity?: string;
  role?: string;
  families?: string[];
  /** The categories of a built-in service a chat allows (a list of names; absent means all), as given by the chat request: only `allowedCategories` and the pool key read it, and a value that is no list is unreadable there. */
  filter_categories?: unknown;
  headers?: Record<string, string>;
  env?: Record<string, string>;
  auth_mode?: string;
  auth_user?: string;
  authorization?: string;
  basic_auth?: { username: string; token: string };
}

// ── Environnement (racine du dépôt, interpréteurs Python et Node) ────────────

const surcharges: { racine: string | null; python: string | null; node: string | null } = {
  racine: null,
  python: null,
  node: null,
};

/** Tests : racine et interpréteurs figés ; rend la fonction qui remet les précédents. */
export function reglerEnvironnementManifeste(r: {
  racine?: string | null;
  python?: string | null;
  node?: string | null;
}): () => void {
  const avant = { ...surcharges };
  if (r.racine !== undefined) surcharges.racine = r.racine;
  if (r.python !== undefined) surcharges.python = r.python;
  if (r.node !== undefined) surcharges.node = r.node;
  return () => Object.assign(surcharges, avant);
}

function racineProjet(): string {
  return surcharges.racine ?? config.PROJECT_ROOT;
}

/** `sys.executable` du core Python : `ELPIS_PYTHON`, sinon le venv du dépôt, sinon `python3` (le core TS n'a pas d'interpréteur). */
export function interpreteurPython(): string {
  if (surcharges.python !== null) return surcharges.python;
  const env = (process.env["ELPIS_PYTHON"] ?? "").trim();
  if (env) return env;
  const venv = path.join(racineProjet(), "venv", "bin", "python");
  return existsSync(venv) ? venv : "python3";
}

/** Repli stdio de familles de l'hôte : `main.mjs --stdio` de l'hôte TS (écart : `python -m toolhost --stdio` en Python). */
export function commandeStdioHote(familles: readonly string[]): RepliStdio {
  return {
    type: TYPE_STDIO,
    command: surcharges.node ?? process.execPath,
    args: [
      joindre(racineProjet(), "apps/toolhost/dist/main.mjs"),
      "--stdio",
      "--families",
      familles.join(","),
    ],
    env: { LOCAL_MCP_TRANSPORT: "stdio" },
  };
}

function expanduser(p: string): string {
  if (p !== "~" && !p.startsWith("~/")) return p;
  return (process.env["HOME"] || homedir()) + p.slice(1);
}

/** `Path(x)` posix : barres doublées et `.` retirés, `..` gardés (pas de résolution). */
function cheminPy(p: string): string {
  if (!p) return ".";
  const absolu = p.startsWith("/");
  const parties = p.split("/").filter((x) => x !== "" && x !== ".");
  const corps = parties.join("/");
  if (absolu) return "/" + corps;
  return corps || ".";
}

function joindre(racine: string, p: string): string {
  const q = cheminPy(p);
  if (q.startsWith("/")) return q;
  const r = cheminPy(racine);
  return q === "." ? r : r === "." ? q : r.endsWith("/") ? r + q : `${r}/${q}`;
}

/** `APP_MCP_MANIFEST` (relu à chaque appel) sinon `<racine>/mcp.json`. */
export function manifestPath(): string {
  const brut = (process.env["APP_MCP_MANIFEST"] ?? "").trim();
  if (brut) {
    const p = cheminPy(expanduser(brut));
    return p.startsWith("/") ? p : joindre(racineProjet(), p);
  }
  return joindre(racineProjet(), "mcp.json");
}

const FINS_DE_LIGNE = new Set([0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x85, 0x2028, 0x2029]);

function premiereLigne(s: string): string {
  for (let i = 0; i < s.length; i++) if (FINS_DE_LIGNE.has(s.charCodeAt(i))) return s.slice(0, i);
  return s;
}

/** `p.read_text(encoding="utf-8")` : décodage strict, BOM conservé. */
function lireTexteUtf8(p: string): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(p));
}

/** `${env:NOM}`, `${file:chemin}` (première ligne), `${python}`, `${root}` ; récursif ; une substitution impossible donne "" et un avertissement. */
export function substitute(
  value: unknown,
  options: { root?: string; warnings?: string[] | null } = {},
): unknown {
  const root = options.root ?? racineProjet();
  const warnings = options.warnings ?? null;
  if (estDict(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, { root, warnings })]));
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, { root, warnings }));
  if (typeof value !== "string" || !value.includes("${")) return value;
  return replacePlaceholders(value, (kind, brut) => {
    const arg = (brut ?? "").trim();
    if (kind === "env") {
      const v = process.env[arg];
      if (v === undefined) warnings?.push(`variable d'environnement absente : ${arg}`);
      return v || "";
    }
    if (kind === "file") {
      let p = cheminPy(expanduser(arg));
      if (!p.startsWith("/")) p = joindre(root, p);
      try {
        const contenu = lireTexteUtf8(p);
        return contenu ? premiereLigne(contenu).trim() : "";
      } catch {
        warnings?.push(`fichier illisible : ${arg}`);
        return "";
      }
    }
    if (kind === "python") return interpreteurPython();
    return root;
  });
}

/** `http://h:8765/mcp/git` → `http://h:8765` : retire un segment de famille connue puis le montage (`/mcp` ou `/sse`). */
export function stripMcpPath(url: string | null | undefined): string {
  const u = trimEndChars((url || "").trim(), "/");
  if (!u) return "";
  const parts = urlsplit(u);
  if (!parts.netloc) return u;
  const segs = parts.path.split("/").filter((x) => x !== "");
  for (let i = 0; i < 2; i++) {
    const dernier = segs[segs.length - 1];
    if (dernier !== undefined && (FAMILY_NAMES.includes(dernier) || dernier === "mcp" || dernier === "sse")) {
      segs.pop();
      continue;
    }
    break;
  }
  return trimEndChars(
    urlunsplit({
      scheme: parts.scheme,
      netloc: parts.netloc,
      path: segs.length > 0 ? ["", ...segs].join("/") : "",
      query: "",
      fragment: "",
    }),
    "/",
  );
}

// ── Modèle ─────────────────────────────────────────────────────────────────

export interface RepliStdio {
  type: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** The ways to reach an entry from a third-party application. */
export type Endpoints = {
  http?: string;
  sse?: string;
  stdio?: { command: string; args: string[]; env: Record<string, string> };
};

export class ServerEntry {
  name: string;
  type = TYPE_HTTP;
  url = "";
  headers: Record<string, string> = {};
  command = "";
  args: string[] = [];
  env: Record<string, string> = {};
  description = "";
  enabled = true;
  role = ROLE_EXTERNAL;
  identity = IDENTITY_TOKEN;
  families: string[] = [];
  default_on: string[] = [];
  default_on_self = false;
  sandbox = "";
  host = "";
  fallback: RepliStdio | null = null;
  /** `x-elpis.fallback: false`: no stdio fallback is derived for this entry. */
  fallbackDisabled = false;
  serve: NonNullable<HostDescriptor["serve"]> = {};
  prompt_fragments: Record<string, string> = {};

  constructor(champs: Partial<ServerEntry> & { name: string }) {
    this.name = champs.name;
    Object.assign(this, champs);
  }

  get isBuiltin(): boolean {
    return this.role === ROLE_TOOLHOST || this.role === ROLE_APP;
  }

  get isNetwork(): boolean {
    return NETWORK_TYPES.includes(this.type) && Boolean(this.url);
  }

  /** Jeton porté par `Authorization: Bearer …` (vide sinon). */
  get token(): string {
    for (const [k, v] of Object.entries(this.headers)) {
      if (k.toLowerCase() !== "authorization") continue;
      const val = v.trim();
      return val.toLowerCase().startsWith("bearer") ? val.slice(6).trim() : val;
    }
    return "";
  }

  /** Config telle que le pool la consomme : une entrée intégrée garde la forme sentinelle, une entrée app sans URL la forme en processus. */
  clientCfg(filterCategories: readonly unknown[] | null = null): ConfigMcp {
    let cfg: ConfigMcp;
    if (this.role === ROLE_APP && !this.isNetwork) {
      cfg = {
        type: TYPE_INPROCESS,
        name: this.name,
        manifest: this.name,
        identity: IDENTITY_META,
        role: this.role,
        families: [...this.families],
      };
    } else if (this.isBuiltin) {
      cfg = {
        type: TYPE_STDIO,
        name: this.name,
        command: BUILTIN_SENTINEL,
        manifest: this.name,
        identity: IDENTITY_META,
        role: this.role,
        families: [...this.families],
      };
    } else {
      cfg = {
        type: this.type,
        name: this.name,
        manifest: this.name,
        identity: this.identity,
        role: this.role,
      };
      if (NETWORK_TYPES.includes(this.type)) {
        cfg.url = this.url;
        if (Object.keys(this.headers).length > 0) cfg.headers = { ...this.headers };
      } else if (this.type === TYPE_STDIO) {
        cfg.command = [this.command, ...this.args].join(" ").trim();
        if (Object.keys(this.env).length > 0) cfg.env = { ...this.env };
      }
    }
    if (filterCategories !== null) cfg.filter_categories = [...filterCategories];
    return marquerConfiance(cfg);
  }

  /** Les façons de joindre cette entrée depuis un applicatif tiers (HTTP streamable, SSE, stdio du repli). */
  endpoints(baseUrl = ""): Endpoints {
    const fam = this.families.length === 1 ? (this.families[0] ?? "") : "";
    let base = trimEndChars(baseUrl || "", "/");
    if (!base && this.url) base = stripMcpPath(this.url);
    const seg = fam ? `/${fam}` : "";
    const out: Endpoints = {};
    if (base) {
      out.http = `${base}/mcp${seg}`;
      if (!(this.role === ROLE_APP && this.isNetwork)) out.sse = `${base}/sse${seg}`;
    }
    const fb = this.fallback;
    if (fb !== null && fb.command !== "")
      out.stdio = { command: fb.command, args: [...fb.args], env: { ...fb.env } };
    return out;
  }
}

/** Where the host of a request resolves: a declared host, a declared host this release could not read (nothing may be sent there or anywhere else), or none. */
type HostChoice = { key: string; unreadable: boolean } | null;

export class Manifest {
  servers = new Map<string, ServerEntry>();
  sandbox_hosts = new Map<string, HostDescriptor>();
  /** Hosts written as objects that did not parse: they stop the host resolution instead of letting another host (and its token) take over. */
  unreadableHosts = new Set<string>();
  /** Every host key in declaration order, readable or not. */
  hostOrder: string[] = [];
  placement: Placement = {};
  /** Entries that were declared but refused, with the role they declared: what counts "how many were declared" sees them. */
  refused: { name: string; role: string }[] = [];
  /** The placement block is present but unreadable: no host is chosen implicitly. */
  placementBlocked = false;
  source = "synthesized";
  path: string | null = null;
  warnings: string[] = [];
  errors: string[] = [];
  loaded_at = 0;
  mtime = 0;
  version = MANIFEST_VERSION;

  private entrees(): ServerEntry[] {
    return [...this.servers.values()];
  }

  /** A `role: toolhost` entry was declared and refused. */
  declaresToolhost(): boolean {
    return this.refused.some((r) => r.role === ROLE_TOOLHOST);
  }

  /** An entry that may be a built-in one (toolhost, app, or not even an object) was declared and refused. */
  declaresBuiltin(): boolean {
    return this.refused.some((r) => r.role === ROLE_TOOLHOST || r.role === ROLE_APP || r.role === "");
  }

  /** La première entrée `role: toolhost` (activée ou non) : transport et jeton de référence. */
  toolhost(): ServerEntry | null {
    return this.entrees().find((e) => e.role === ROLE_TOOLHOST) ?? null;
  }

  toolhosts(enabledOnly = true): ServerEntry[] {
    return this.entrees().filter((e) => e.role === ROLE_TOOLHOST && (e.enabled || !enabledOnly));
  }

  /** Entrées `role: app` (familles liées au compte, servies en processus par main, ou par le serveur de leur URL si elles en ont une). */
  apps(enabledOnly = true): ServerEntry[] {
    return this.entrees().filter((e) => e.role === ROLE_APP && (e.enabled || !enabledOnly));
  }

  /** The host a request resolves to: the key given, else the placement's, `main`, then the first declared. */
  chooseHost(key: string | null = ""): HostChoice {
    const known = (c: string): boolean =>
      c !== "" && (this.sandbox_hosts.has(c) || this.unreadableHosts.has(c));
    const as = (c: string): HostChoice => ({ key: c, unreadable: this.unreadableHosts.has(c) });
    const k = (key ?? "").trim();
    if (known(k)) return as(k);
    if (this.placementBlocked) return { key: "", unreadable: true };
    for (const c of [this.placement.host ?? "", "main"]) if (known(c)) return as(c);
    const first = this.hostOrder[0];
    return first === undefined ? null : as(first);
  }

  /** Descripteur d'hôte : clé donnée, sinon celle du placement, `main`, puis le premier déclaré. */
  host(key: string | null = ""): HostDescriptor {
    const choice = this.chooseHost(key);
    if (choice === null || choice.unreadable) return {};
    return { ...this.sandbox_hosts.get(choice.key) };
  }

  /** Origine de l'hôte d'outils : descripteur d'hôte, sinon dérivée d'une entrée toolhost réseau. */
  hostBaseUrl(key: string | null = ""): string {
    if (this.chooseHost(key)?.unreadable === true) return "";
    const url = trimEndChars((this.host(key).url ?? "").trim(), "/");
    if (url) return stripMcpPath(url);
    for (const e of this.toolhosts()) if (e.isNetwork) return stripMcpPath(e.url);
    return "";
  }

  /** Base du service MCP (`…/mcp`), à laquelle un client ajoute `/<famille>`. */
  mcpBaseUrl(key: string | null = ""): string {
    const base = this.hostBaseUrl(key);
    return base ? base + "/mcp" : "";
  }

  /** Jeton de service de l'hôte : descripteur, sinon `Authorization` d'une entrée toolhost. */
  hostToken(key: string | null = ""): string {
    if (this.chooseHost(key)?.unreadable === true) return "";
    const tok = (this.host(key).token ?? "").trim();
    if (tok) return tok.toLowerCase().startsWith("bearer") ? tok.slice(7).trim() : tok;
    for (const e of this.toolhosts()) if (e.token) return e.token;
    return "";
  }

  builtins(enabledOnly = true): ServerEntry[] {
    return this.entrees().filter((e) => e.isBuiltin && (e.enabled || !enabledOnly));
  }

  externals(enabledOnly = true): ServerEntry[] {
    return this.entrees().filter((e) => !e.isBuiltin && (e.enabled || !enabledOnly));
  }

  get(name: string | null | undefined): ServerEntry | null {
    return this.servers.get((name ?? "").trim()) ?? null;
  }

  /** Familles à enregistrer sur l'hôte d'outils (une entrée app réseau est servie par son propre service). */
  families(): string[] {
    const want = new Set<string>();
    for (const e of this.builtins()) {
      if (e.role === ROLE_APP && e.isNetwork) continue;
      for (const f of e.families) want.add(f);
    }
    const out = FAMILY_NAMES.filter((f) => want.has(f));
    return out.length > 0
      ? out
      : this.builtins().length === 0 && !this.declaresBuiltin()
        ? [...FAMILY_NAMES]
        : [];
  }

  toolhostFamilies(): string[] {
    const want = new Set(this.toolhosts().flatMap((e) => e.families));
    return FAMILY_NAMES.filter((f) => want.has(f));
  }

  entryForFamily(family: string | null | undefined): ServerEntry | null {
    const fam = (family ?? "").trim().toLowerCase();
    return this.builtins().find((e) => e.families.includes(fam)) ?? null;
  }

  /** Catégories pré-cochées dans un nouveau chat, dérivées des `default_on` des entrées intégrées. */
  defaultOnCategories(): Set<string> {
    const out = new Set<string>();
    for (const e of this.builtins()) for (const fam of e.default_on) out.add(FAMILY_CATEGORY[fam] ?? fam);
    return out;
  }

  defaultOnExternals(): string[] {
    return this.externals()
      .filter((e) => e.default_on_self)
      .map((e) => e.name);
  }

  /** Vue d'administration, jetons masqués. */
  toPublicDict(): Dict {
    const masquer = (h: Record<string, string>): Dict =>
      Object.fromEntries(
        Object.entries(h).map(([k, v]) => [k, k.toLowerCase() === "authorization" && v ? "***" : v]),
      );
    const base = this.hostBaseUrl();
    const servers = this.entrees().map((e) => ({
      endpoints: e.endpoints(e.role === ROLE_TOOLHOST ? base : ""),
      name: e.name,
      type: e.type,
      url: e.url,
      headers: masquer(e.headers),
      command: e.command,
      args: [...e.args],
      description: e.description,
      enabled: e.enabled,
      role: e.role,
      identity: e.identity,
      families: [...e.families],
      default_on: [...e.default_on],
      default_on_self: e.default_on_self,
      has_token: Boolean(e.token),
      fallback: Boolean(e.fallback),
      sandbox: e.sandbox,
      host: e.host,
    }));
    const hotes = Object.fromEntries(
      [...this.sandbox_hosts].map(([k, v]) => [
        k,
        Object.fromEntries(Object.entries(v).map(([kk, vv]) => [kk, kk === "token" && vv ? "***" : vv])),
      ]),
    );
    return {
      version: this.version,
      source: this.source,
      host_base_url: base,
      mcp_base_url: this.mcpBaseUrl(),
      path: this.path ?? "",
      loaded_at: this.loaded_at,
      servers,
      sandbox_hosts: hotes,
      placement: { ...this.placement },
      warnings: [...this.warnings],
      errors: [...this.errors],
    };
  }
}

/** The declared hosts as the manifest reads them: the single source for whoever routes to a host. */
export interface DeclaredHosts {
  hosts: ReadonlyMap<string, HostDescriptor>;
  unreadable: ReadonlySet<string>;
  placement: Placement;
  placementBlocked: boolean;
  /** Declaration order, readable or not. */
  order: readonly string[];
}

/** The hosts, placement and unreadable hosts of the loaded manifest: what code that routes to a host reads, so every reader sees the same file the same way. */
export function declaredHosts(): DeclaredHosts {
  const m = load();
  return {
    hosts: m.sandbox_hosts,
    unreadable: m.unreadableHosts,
    placement: m.placement,
    placementBlocked: m.placementBlocked,
    order: m.hostOrder,
  };
}

/** Bloc `{"mcpServers": {…}}` prêt à coller dans un autre applicatif ; le jeton n'y est que s'il est fourni. */
export function exportServers(
  entries: ServerEntry[],
  options: { baseUrl?: string; transport?: string; token?: string; prefix?: string } = {},
): Dict {
  let transport = (options.transport || "http").trim().toLowerCase();
  if (["streamable-http", "streamable_http", "remote"].includes(transport)) transport = "http";
  const out: Dict = {};
  for (const e of entries) {
    const eps = e.endpoints(e.role === ROLE_TOOLHOST ? (options.baseUrl ?? "") : "");
    const name = options.prefix ? `${options.prefix}${e.name}` : e.name;
    let spec: Dict;
    if (transport === "stdio") {
      const st = eps.stdio;
      if (st === undefined) continue;
      spec = { type: TYPE_STDIO, command: st.command, args: [...st.args] };
      if (Object.keys(st.env).length > 0) spec["env"] = { ...st.env };
    } else {
      const url = transport === "http" ? eps.http : transport === "sse" ? eps.sse : undefined;
      if (!url) continue;
      spec = { type: transport === "sse" ? TYPE_SSE : TYPE_HTTP, url };
      if (options.token) spec["headers"] = { Authorization: `Bearer ${options.token}` };
    }
    if (e.description) spec["description"] = e.description;
    out[name] = spec;
  }
  return { mcpServers: out };
}

// ── Normalisation ──────────────────────────────────────────────────────────

const KIND_OF_ALIAS: Readonly<Record<(typeof TYPE_ALIASES)[number], string>> = {
  http: TYPE_HTTP,
  "streamable-http": TYPE_HTTP,
  streamable_http: TYPE_HTTP,
  streamablehttp: TYPE_HTTP,
  remote: TYPE_HTTP,
  sse: TYPE_SSE,
  stdio: TYPE_STDIO,
  local: TYPE_STDIO,
  inprocess: TYPE_INPROCESS,
  "in-process": TYPE_INPROCESS,
};

function entryKind(alias: ServerEntryFields["type"], hasUrl: boolean, hasCommand: boolean): string {
  if (alias !== undefined) return KIND_OF_ALIAS[alias];
  if (hasUrl) return TYPE_HTTP;
  if (hasCommand) return TYPE_STDIO;
  return TYPE_HTTP;
}

/** Command-line words as text; a number that is not a whole number is read as its text, with a warning. */
function wordsOf(words: readonly (string | number)[], where: string, warnings: string[]): string[] {
  return words.map((w, i) => {
    if (typeof w === "number" && !Number.isSafeInteger(w))
      warnings.push(`${where}/${i} : decimal number read as its text`);
    return String(w);
  });
}

/** Header or variable map → texts: a whole number reads as its digits, an empty name is left out with a warning. */
function textEntries(
  map: Record<string, string | number | null> | undefined,
  where: string,
  warnings: string[],
): Record<string, string> {
  const entries: [string, string][] = [];
  for (const [k, v] of Object.entries(map ?? {})) {
    if (v === null) continue;
    if (k === "") warnings.push(`${where} : entry with an empty name ignored`);
    else {
      if (typeof v === "number" && !Number.isSafeInteger(v))
        warnings.push(`${where}/${k} : decimal number read as its text`);
      entries.push([k, String(v)]);
    }
  }
  return Object.fromEntries(entries);
}

/** Known families in canonical order; a list, or the `all,-x` grammar (a boolean names no family: the entry's default applies); an unknown name is ignored with a warning. */
function familyNames(
  value: string[] | string | boolean | undefined,
  warnings: string[],
  where: string,
): string[] {
  if (value === undefined || typeof value === "boolean") return [];
  if (typeof value === "string") return parseFamilies(value, (m) => warnings.push(`${where} : ${m}`));
  const wanted = new Set(value.map((x) => x.trim().toLowerCase()));
  for (const u of [...wanted].filter((x) => !FAMILY_NAMES.includes(x)).sort(comparePointsDeCode))
    warnings.push(`${where} : famille d'outils inconnue ignorée : ${reprPy(u)}`);
  return FAMILY_NAMES.filter((f) => wanted.has(f));
}

/** An external server is pre-selected for new chats when `default_on` is `true` or a non-empty text or list. */
function selectedByDefault(value: string[] | string | boolean | undefined): boolean {
  if (typeof value === "boolean") return value;
  return value !== undefined && value.length > 0;
}

/** Raw entry (already substituted) → `ServerEntry`, or `null` when it is refused (the reason is in `warnings`, naming keys and never values). */
export function normalizeEntry(name: string, raw: unknown, warnings: string[]): ServerEntry | null {
  return readEntry(name, raw, warnings).entry;
}

/** The role a refused entry declared, read from the raw object without the schema (`null`: not an object). */
function declaredRole(raw: unknown): string | null {
  if (!estDict(raw)) return null;
  const xe = raw["x-elpis"];
  const role = estDict(xe) ? xe["role"] : undefined;
  return typeof role === "string" ? role.trim().toLowerCase() : ROLE_EXTERNAL;
}

/** An entry read, or refused: for a schema refusal, the role it declared (`""` when it is not an object), so what counts "declared" entries sees it. */
interface EntryRead {
  entry: ServerEntry | null;
  refusedRole: string | null;
}

function readEntry(name: string, raw: unknown, warnings: string[]): EntryRead {
  if (!estDict(raw)) {
    warnings.push(`${name} : entrée ignorée (pas un objet)`);
    return { entry: null, refusedRole: "" };
  }
  const prepared = prepareEntry(raw, name);
  warnings.push(...prepared.notes);
  const read = readItem(serverEntrySchema, prepared.value, [name], ENTRY_TOLERATED);
  if (!read.ok) {
    warnings.push(`${name} : entry skipped — ${read.reasons.join("; ")}`);
    return { entry: null, refusedRole: declaredRole(raw) };
  }
  const stripped = unknownKeys(serverEntrySchema, prepared.value);
  if (stripped.length > 0) warnings.push(`${name} : unknown key ignored (${stripped.join(", ")})`);
  warnings.push(...read.warnings);
  const entry = buildEntry(name, read.value, warnings);
  return { entry, refusedRole: null };
}

function buildEntry(name: string, e: ServerEntryFields, warnings: string[]): ServerEntry | null {
  const xe = e["x-elpis"] ?? {};
  const url = (e.url ?? "").trim();
  const command = (e.command ?? "").trim();
  const args = wordsOf(e.args ?? [], `${name}/args`, warnings);
  const role = xe.role ?? ROLE_EXTERNAL;
  let typ = entryKind(e.type, Boolean(url), Boolean(command));
  const isBuiltin = role === ROLE_TOOLHOST || role === ROLE_APP;
  if (role === ROLE_APP && !url && !command) typ = TYPE_INPROCESS;
  if (NETWORK_TYPES.includes(typ) && !url && !isBuiltin) {
    warnings.push(`${name} : serveur réseau sans url — ignoré`);
    return null;
  }
  if (typ === TYPE_STDIO && !command && !isBuiltin) {
    warnings.push(`${name} : serveur stdio sans command — ignoré`);
    return null;
  }
  if (typ === TYPE_INPROCESS && !isBuiltin) {
    warnings.push(`${name} : type inprocess réservé aux entrées intégrées — ignoré`);
    return null;
  }

  let identity = xe.identity ?? (isBuiltin ? IDENTITY_META : IDENTITY_TOKEN);
  if (identity === IDENTITY_META && !isBuiltin) {
    warnings.push(`${name} : identity=meta refusée pour un serveur externe → token`);
    identity = IDENTITY_TOKEN;
  }

  const families = familyNames(xe.families, warnings, name);
  const defaultOnRaw = xe.default_on;
  const defaultOn = isBuiltin
    ? (defaultOnRaw === true
        ? [...families]
        : familyNames(defaultOnRaw, warnings, `${name}.default_on`)
      ).filter((f) => families.includes(f))
    : [];

  const fb = xe.fallback;
  let fallback: RepliStdio | null = null;
  if (fb !== undefined && fb !== false) {
    const fbCommand = fb.command.trim();
    if (fbCommand)
      fallback = {
        type: TYPE_STDIO,
        command: fbCommand,
        args: wordsOf(fb.args ?? [], `${name}/x-elpis/fallback/args`, warnings),
        env: textEntries(fb.env, `${name}/x-elpis/fallback/env`, warnings),
      };
    else warnings.push(`${name} : fallback invalide (command manquante) — ignoré`);
  }

  const sandbox = (xe.sandbox ?? "").trim();
  return new ServerEntry({
    name,
    type: typ,
    url,
    headers: textEntries(e.headers, `${name}/headers`, warnings),
    command,
    args,
    env: textEntries(e.env, `${name}/env`, warnings),
    description: (e.description ?? "").trim(),
    enabled: e.enabled ?? true,
    role,
    identity,
    families,
    default_on: defaultOn,
    default_on_self: isBuiltin ? false : selectedByDefault(defaultOnRaw),
    sandbox,
    host: xe.host !== undefined && xe.host !== "" ? xe.host.trim() : sandbox,
    fallback,
    fallbackDisabled: fb === false,
    serve: xe.serve ?? {},
    prompt_fragments: { ...xe.prompt_fragments },
  });
}

/** Published schema location (the manifest is read through the schemas in `manifest-schema.ts`, never from this file). */
export function schemaPath(): string {
  return joindre(racineProjet(), "docs/schemas/mcp.schema.json");
}

// ── Synthèse depuis la config héritée (aucun fichier) ───────────────────────

function toolhostHerite(warnings: string[]): Dict {
  const url = config.LOCAL_MCP_URL.trim();
  const token = config.LOCAL_MCP_TOKEN; // already trimmed where the config reads it
  const famsBrut = config.LOCAL_MCP_TOOL_FAMILIES || "all";
  const familles = parseFamilies(famsBrut, (m) => warnings.push(m));
  const compte = familles.filter((f) => (APP_FAMILIES as readonly string[]).includes(f));
  if (compte.length > 0)
    warnings.push(
      `sans mcp.json, l'hôte d'outils ne sert plus les familles du compte (${compte.join(", ")}) : ./elpis configure écrit mcp.json, qui les fait servir par main`,
    );
  const entry: Dict = {
    type: url ? (trimEndChars(url, "/").endsWith("/sse") ? TYPE_SSE : TYPE_HTTP) : TYPE_STDIO,
    description: "Outils intégrés (service local d'outils)",
    "x-elpis": {
      role: ROLE_TOOLHOST,
      identity: IDENTITY_META,
      families: familles,
      default_on: [],
      fallback: commandeStdioHote(familles),
    },
  };
  if (url) entry["url"] = url;
  if (token) entry["headers"] = { Authorization: `Bearer ${token}` };
  return entry;
}

/** `mcp.local_servers` (registre déprécié) → entrées externes du manifeste synthétisé. */
function serveursHerites(warnings: string[]): Dict {
  const registry = config.LOCAL_MCP_SERVERS_RAW;
  if (!estDict(registry)) return {};
  const extras = Object.entries(registry).filter(([k]) => k.trim() !== "" && k !== "local-tools");
  if (extras.length > 0)
    warnings.push(
      "config.json › mcp.local_servers est déprécié : déclarez ces serveurs dans mcp.json (mcpServers)",
    );
  const out: [string, Dict][] = [];
  for (const [name, spec] of extras) {
    if (!estDict(spec)) {
      warnings.push(`mcp.local_servers/${name} : ignored (not an object)`);
      continue;
    }
    const { transport, type, ...rest } = spec;
    out.push([
      name.trim(),
      {
        ...rest,
        type: Object.hasOwn(spec, "transport") ? transport : type,
        "x-elpis": { role: ROLE_EXTERNAL },
      },
    ]);
  }
  return Object.fromEntries(out);
}

function synthetiser(warnings: string[]): Dict {
  const servers: Dict = { [DEFAULT_TOOLHOST_NAME]: toolhostHerite(warnings), ...serveursHerites(warnings) };
  return { version: MANIFEST_VERSION, mcpServers: servers };
}

// ── Surcharges d'environnement ───────────────────────────────────────────────

/** `LOCAL_MCP_URL` / `_TOKEN` / `_TOOL_FAMILIES` en environnement priment sur le fichier, pour toutes les entrées intégrées. */
function appliquerSurchargesEnv(m: Manifest, warnings: string[]): void {
  const servers = m.servers;
  const ths = [...servers.values()].filter((e) => e.role === ROLE_TOOLHOST);
  const choice = m.chooseHost("");
  const target = choice !== null && !choice.unreadable ? m.sandbox_hosts.get(choice.key) : undefined;
  const url = (process.env["LOCAL_MCP_URL"] || "").trim();
  if (url && (ths.length > 0 || m.declaresToolhost())) {
    const base = stripMcpPath(url);
    const segs = urlsplit(trimEndChars(url, "/"))
      .path.split("/")
      .filter((x) => x !== "");
    const montage = segs.includes("sse") ? "/sse" : "/mcp";
    for (const e of ths) {
      const fam = e.families.length === 1 ? (e.families[0] ?? "") : "";
      e.url = `${base}${montage}` + (fam ? `/${fam}` : "");
      e.type = montage === "/sse" ? TYPE_SSE : TYPE_HTTP;
    }
    if (target) target.url = base;
  }
  const tok = (process.env["LOCAL_MCP_TOKEN"] || "").trim();
  if (tok) {
    if (target) target.token = tok;
    const cibles = [...ths, ...[...servers.values()].filter((x) => x.role === ROLE_APP && x.isNetwork)];
    for (const e of cibles)
      e.headers = {
        ...Object.fromEntries(Object.entries(e.headers).filter(([k]) => k.toLowerCase() !== "authorization")),
        Authorization: `Bearer ${tok}`,
      };
  }
  const fams = process.env["LOCAL_MCP_TOOL_FAMILIES"];
  if (fams !== undefined && fams.trim()) {
    const voulues = new Set(parseFamilies(fams, (msg) => warnings.push(msg)));
    for (const [name, e] of [...servers]) {
      if (!e.isBuiltin) continue;
      const gardees = e.families.filter((f) => voulues.has(f));
      if (gardees.length === 0) servers.delete(name);
      else {
        e.families = gardees;
        e.default_on = e.default_on.filter((f) => gardees.includes(f));
      }
    }
  }
}

// ── Construction et chargement (cache par mtime ; synthèse recalculée à chaque appel) ──

/** Repli stdio dérivé d'une entrée toolhost réseau qui n'en déclare pas (`"fallback": false` le refuse). */
function deriverReplis(entries: ServerEntry[]): void {
  for (const e of entries) {
    if (e.fallback !== null || !e.isNetwork || e.fallbackDisabled) continue;
    if (e.families.length === 0) continue;
    e.fallback = commandeStdioHote(e.families);
  }
}

const JSON_TOKENS = /"(?:[^"\\]|\\.)*"|[{}[\]:,]|[^\s{}[\]:,"]+/gu;

/** Keys of the `sandboxHosts` / `toolHosts` objects in the order of the text (a JS object puts whole-number keys first). */
function hostKeyOrder(text: string): Map<string, string[]> {
  const tokens = text.match(JSON_TOKENS) ?? [];
  const order = new Map<string, string[]>();
  let i = 0;
  const value = (parent: string | null, depth: number): void => {
    const token = tokens[i++];
    if (token === "[") {
      while (i < tokens.length && tokens[i] !== "]") {
        value(null, depth + 1);
        if (tokens[i] === ",") i++;
      }
      i++;
    } else if (token === "{") {
      const keys: string[] = [];
      while (i < tokens.length && tokens[i] !== "}") {
        const key: unknown = JSON.parse(tokens[i] ?? '""');
        i += 2;
        if (typeof key === "string" && !keys.includes(key)) keys.push(key);
        value(depth === 0 && typeof key === "string" ? key : null, depth + 1);
        if (tokens[i] === ",") i++;
      }
      i++;
      if (depth === 1 && parent !== null) order.set(parent, keys);
    }
  };
  try {
    value(null, 0);
  } catch {
    order.clear();
  }
  return order;
}

/** Reads the host sections: each host is its own item; one that is not an object or does not parse leaves a tombstone on its key. */
function readHosts(m: Manifest, root: Dict, order: Map<string, string[]>, warnings: string[]): void {
  for (const section of ["sandboxHosts", "toolHosts"]) {
    if (!Object.hasOwn(root, section)) continue;
    const declared = root[section];
    if (!estDict(declared)) {
      warnings.push(`${section} : ignored (not an object)`);
      continue;
    }
    const keys = order.get(section)?.filter((k) => Object.hasOwn(declared, k)) ?? Object.keys(declared);
    for (const key of keys) {
      const spec = declared[key];
      if (!m.hostOrder.includes(key)) m.hostOrder.push(key);
      const at = `${section}/${key}`;
      const prepared = prepareHost(spec, at);
      const read = estDict(spec)
        ? readItem(hostSchema, prepared.value, [section, key], HOST_TOLERATED)
        : { ok: false as const, reasons: [`${at} : expected an object`] };
      if (!read.ok) {
        m.unreadableHosts.add(key);
        m.sandbox_hosts.delete(key);
        warnings.push(`${at} : host skipped — ${read.reasons.join("; ")}`);
        continue;
      }
      warnings.push(...prepared.notes, ...read.warnings);
      const stripped = unknownKeys(hostSchema, prepared.value);
      if (stripped.length > 0) warnings.push(`${at} : unknown key ignored (${stripped.join(", ")})`);
      if (!m.unreadableHosts.has(key))
        m.sandbox_hosts.set(key, { ...m.sandbox_hosts.get(key), ...read.value });
    }
  }
}

function readPlacement(m: Manifest, root: Dict, warnings: string[]): void {
  if (!Object.hasOwn(root, "placement") || root["placement"] === null) return;
  const prepared = preparePlacement(root["placement"]);
  const read = estDict(root["placement"])
    ? readItem(placementSchema, prepared.value, ["placement"], PLACEMENT_TOLERATED)
    : { ok: false as const, reasons: ["placement : expected an object"] };
  if (!read.ok) {
    m.placementBlocked = true;
    warnings.push(`placement : block skipped, no host is chosen implicitly — ${read.reasons.join("; ")}`);
    return;
  }
  warnings.push(...prepared.notes, ...read.warnings);
  const stripped = unknownKeys(placementSchema, prepared.value);
  if (stripped.length > 0) warnings.push(`placement : unknown key ignored (${stripped.join(", ")})`);
  m.placement = read.value;
}

function construire(
  raw: Dict,
  source: string,
  chemin: string | null,
  mtime: number,
  warnings: string[],
  errors: string[],
  text = "",
): Manifest {
  const root = racineProjet();
  const sousAvert: string[] = [];
  const substituted = substitute(raw, { root, warnings: sousAvert });
  const rawSub: Dict = estDict(substituted) ? substituted : {};
  warnings.push(...sousAvert);
  const m = new Manifest();
  const rootKey = Object.hasOwn(rawSub, "mcpServers")
    ? "mcpServers"
    : Object.hasOwn(rawSub, "servers")
      ? "servers"
      : null;
  if (rootKey === null) errors.push("clé racine absente : mcpServers (ou servers)");
  else if (!estDict(rawSub[rootKey])) errors.push(`${rootKey} doit être un objet nom → serveur`);
  if (Object.hasOwn(rawSub, "mcpServers") && Object.hasOwn(rawSub, "servers"))
    errors.push("(racine) : mcpServers and servers are both present, servers is ignored");
  const serversRaw = rootKey !== null && estDict(rawSub[rootKey]) ? rawSub[rootKey] : {};
  for (const [name, spec] of Object.entries(serversRaw)) {
    const trimmed = name.trim();
    if (!trimmed) continue;
    if (!SERVER_NAME_PATTERN.test(trimmed))
      warnings.push(`${showPath([rootKey ?? "servers", name])} : name outside the published pattern`);
    const { entry, refusedRole } = readEntry(trimmed, spec, warnings);
    if (entry !== null) m.servers.set(entry.name, entry);
    else if (refusedRole !== null) m.refused.push({ name: trimmed, role: refusedRole });
  }
  readHosts(m, rawSub, hostKeyOrder(text), warnings);
  readPlacement(m, rawSub, warnings);
  let ths = [...m.servers.values()].filter((e) => e.role === ROLE_TOOLHOST);
  if (ths.length === 1 && !m.declaresToolhost() && ths[0] !== undefined && ths[0].families.length === 0)
    ths[0].families = [...FAMILY_NAMES];
  if (ths.length === 0 && m.declaresToolhost())
    warnings.push("toolhost entries are declared but none can be read: no family is served");
  for (const e of ths)
    if (e.families.length === 0)
      warnings.push(`${e.name} : entrée toolhost sans x-elpis.families — aucun outil ne lui est rattaché`);
  if (source === "file") {
    appliquerSurchargesEnv(m, warnings);
    ths = [...m.servers.values()].filter((e) => e.role === ROLE_TOOLHOST);
  }
  deriverReplis(ths);
  let version = MANIFEST_VERSION;
  if (Object.hasOwn(rawSub, "version") && rawSub["version"] !== null) {
    const given = rawSub["version"];
    const digits = typeof given === "string" && /^\d{1,15}$/.test(given.trim());
    const v = versionSchema.safeParse(digits ? Number(given.trim()) : given);
    if (v.success) {
      version = v.data;
      if (digits) warnings.push("version : whole number written as text, read as a number");
    } else warnings.push("version : ignored (expected a whole number, 1 or more)");
  }
  Object.assign(m, { source, path: chemin, warnings, errors, loaded_at: Date.now() / 1000, mtime, version });
  return m;
}

const log = (): ReturnType<typeof journalDe> => journalDe("mcp.json");

let cache: Manifest | null = null;
let cleCache = "";

/** Entrées `role: app` sans URL : familles du compte servies par le serveur MCP en processus de main (journalisé au chargement). */
function signalerEntreesEnProcessus(m: Manifest): void {
  for (const e of m.builtins(false))
    if (e.type === TYPE_INPROCESS)
      log().info(
        `${e.name} : entrée role=app sans url — familles ${e.families.join(",") || "(aucune)"} servies en processus par le core`,
      );
}

/** Le manifeste courant : fichier présent → cache invalidé par son mtime ; absent → synthèse depuis la config héritée. */
export function load(force = false): Manifest {
  const p = manifestPath();
  let mtime = 0;
  let mtimeNs = "";
  try {
    const st = statSync(p, { bigint: true });
    if (st.isFile()) {
      mtime = Number(st.mtimeNs) / 1e9;
      mtimeNs = st.mtimeNs.toString();
    }
  } catch {
    mtime = 0;
  }
  if (mtime > 0) {
    const cle = `${p}\u0000${mtimeNs}`;
    if (!force && cache !== null && cleCache === cle) return cache;
    const warnings: string[] = [];
    const errors: string[] = [];
    let raw: unknown;
    let text = "";
    try {
      text = lireTexteUtf8(p);
      raw = parseJsonNonFinite(text);
    } catch (e) {
      errors.push(`${path.basename(p)} illisible : ${e instanceof Error ? e.message : String(e)}`);
      raw = null;
    }
    let m: Manifest;
    if (errors.length > 0 && !estDict(raw)) {
      log().error(`${errors.join("; ")} — repli sur la configuration héritée`);
      m = construire(synthetiser(warnings), "synthesized", p, mtime, warnings, errors);
    } else {
      if (!estDict(raw))
        throw new Error(
          `the manifest must hold an object, got ${Array.isArray(raw) ? "a list" : raw === null ? "null" : typeof raw}`,
        );
      m = construire(raw, "file", p, mtime, warnings, errors, text);
      for (const w of errors) log().warn(`schéma : ${w}`);
      if (m.toolhost() === null && !m.declaresToolhost())
        m.warnings.push("aucune entrée role=toolhost : le service d'outils intégré n'est pas déclaré");
    }
    for (const w of m.warnings) log().warn(w);
    signalerEntreesEnProcessus(m);
    cache = m;
    cleCache = cle;
    return m;
  }
  const warnings: string[] = [];
  return construire(synthetiser(warnings), "synthesized", null, 0, warnings, []);
}

/** Relecture forcée (route d'administration) et purge du cache. */
export function reload(): Manifest {
  cache = null;
  cleCache = "";
  return load(true);
}

/** Purge du cache sans relecture (tests, invalidation). */
export function oublierManifeste(): void {
  cache = null;
  cleCache = "";
}

// ── Raccourcis ─────────────────────────────────────────────────────────────

export function toolhostEntry(): ServerEntry | null {
  return load().toolhost();
}

/** Config sentinelle du service intégré, telle que la route de chat, les sous-agents et le pré-chauffage l'envoient au pool. */
export function builtinClientCfg(
  filterCategories: readonly unknown[] | null = null,
  name: string | null = null,
): ConfigMcp {
  const th = toolhostEntry();
  if (th === null) {
    const cfg: ConfigMcp = {
      type: TYPE_STDIO,
      name: name || DEFAULT_TOOLHOST_NAME,
      command: BUILTIN_SENTINEL,
      identity: IDENTITY_META,
    };
    if (filterCategories !== null) cfg.filter_categories = [...filterCategories];
    return cfg;
  }
  const cfg = th.clientCfg(filterCategories);
  if (name) cfg.name = name;
  return cfg;
}

/** Configs de pool de toutes les entrées intégrées activées, une par entrée ; sentinelle nue si le manifeste n'en a aucune. */
export function builtinClientCfgs(filterCategories: readonly unknown[] | null = null): ConfigMcp[] {
  const out = load()
    .builtins()
    .map((e) => e.clientCfg(filterCategories));
  if (out.length === 0) out.push(builtinClientCfg(filterCategories));
  return out;
}

/** Config de pool d'une entrée externe activée (par nom) : le serveur fait autorité, le navigateur n'envoie que le nom. */
export function resolveExternalCfg(name: string | null | undefined): ConfigMcp | null {
  const e = load().get(name);
  if (e === null || !e.enabled || e.isBuiltin) return null;
  return e.clientCfg(null);
}

/** `(url, jeton)` du service intégré partagé ; sans jeton de service, rien à relayer ni à publier. */
export function serviceUpstream(): [string | null, string] {
  const m = load();
  if (!m.toolhosts().some((e) => e.isNetwork)) return [null, ""];
  const base = m.mcpBaseUrl();
  const tok = m.hostToken();
  if (!base || !tok) return [null, ""];
  return [base, tok];
}
