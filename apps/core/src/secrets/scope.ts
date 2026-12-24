// SPDX-License-Identifier: MIT
/** apps/core/src/secrets/scope.ts — rules of a secret: name (slug), scope by kind (exact origins, host and path of a repo, connector, server), policy, username, value, metadata, AAD bound to the columns that decide its use. */
import { createHash } from "node:crypto";

import { pathCovers, typedPath } from "@elpis/common/repo-url";
import {
  GENRES_SECRET,
  ORIGINES_SECRET_MAX,
  POLITIQUE_SECRET_DEFAUT,
  RE_NOM_SECRET,
  VALEUR_SECRET_MAX,
} from "@elpis/contracts";
import type { GenreSecret, PolitiqueSecret, PorteeSecret } from "@elpis/contracts";
import { NOM_CLE_IMAGES } from "@elpis/db";

import { ErreurSecret } from "./erreurs";

const USERNAME_MAX = 256;
const META_MAX = 4096;
const SERVER_ID = /^[\x21-\x7e]{1,128}$/u;
const HOST_PORT = /^(\[[0-9A-Fa-f:.]+\]|[^:[\]]+)(?::(\d{1,5}))?$/u;
const CONTROL_CHAR = /\p{Cc}/u;

export function isSecretKind(v: unknown): v is GenreSecret {
  return typeof v === "string" && (GENRES_SECRET as readonly string[]).includes(v);
}

/** Kinds whose scope is a list of exact origins. */
export function byOrigins(kind: GenreSecret): boolean {
  return kind === "web-login" || kind === "http-auth";
}

export function validateName(raw: unknown): string {
  if (typeof raw !== "string" || !RE_NOM_SECRET.test(raw))
    throw new ErreurSecret(
      422,
      "secret_name_invalid",
      "Invalid name: 1 to 48 characters among a-z, 0-9, '.', '_' and '-', starting with a letter or a digit.",
    );
  return raw;
}

/** Exact origin `scheme://host[:port]` of an http(s) address (WHATWG: lower-case host and punycode, default port omitted), like the browser's exact origin; `null` otherwise. */
export function exactHttpOrigin(adresse: string): string | null {
  const raw = adresse.trim();
  if (!raw || raw.length > 2048 || !URL.canParse(raw)) return null;
  const u = new URL(raw);
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
  return u.origin;
}

/** Origin typed in a scope: a bare origin (no account, path, query or fragment), normalized. */
function scopeOrigin(raw: string): string | null {
  const t = raw.trim();
  if (!t || t.length > 2048 || !URL.canParse(t)) return null;
  const u = new URL(t);
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (!u.hostname || u.username || u.password || u.pathname !== "/" || u.search || u.hash) return null;
  return t.endsWith("?") || t.endsWith("#") ? null : u.origin;
}

/** `host[:port]` of a git repo: host normalized by WHATWG (lower case, punycode), port kept as is (1 to 65535). */
export function exactHost(raw: string): string | null {
  const t = raw.trim();
  const m = t.length <= 300 && !/[\s/?#@\\]/u.test(t) ? HOST_PORT.exec(t) : null;
  if (m === null || !URL.canParse(`http://${m[1] ?? ""}/`)) return null;
  const u = new URL(`http://${m[1] ?? ""}/`);
  if (!u.hostname) return null;
  const port = m[2];
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65_535 || port.startsWith("0"))) return null;
  return port === undefined ? u.hostname : `${u.hostname}:${port}`;
}

/** Host and path of a registered git scope (`path` absent: the whole host). */
export function gitScope(p: PorteeSecret): { host: string; path: string } {
  const fields = p as { host?: unknown; path?: unknown };
  return {
    host: typeof fields.host === "string" ? fields.host : "",
    path: typeof fields.path === "string" ? fields.path : "",
  };
}

function scopeRefusal(message: string): ErreurSecret {
  return new ErreurSecret(422, "secret_scope_invalid", message);
}

/** Owner and name of a secret, on which the scope of a token depends. */
interface Holder {
  proprietaire: number | null;
  nom: string;
}

/** The only token with a scope: the image engine key (instance secret `image-engine`), reserved to the engine's exact origin. */
function tokenHasOrigins(t: Holder | undefined): boolean {
  return t !== undefined && t.proprietaire === null && t.nom === NOM_CLE_IMAGES;
}

/** Prefix reserved for the secrets of identity providers (instance secrets `auth-<id>`). */
const AUTH_SECRET_PREFIX = "auth-";

/** Name reserved for identity providers: never created, read, changed or deleted by the vault routes. */
export function isReservedAuthName(name: string): boolean {
  return name.startsWith(AUTH_SECRET_PREFIX);
}

/** Instance token of identity providers: scope by hosts and ports. */
function tokenHasHosts(t: Holder | undefined): boolean {
  return t !== undefined && t.proprietaire === null && isReservedAuthName(t.nom);
}

/** Host `host:port` of an identity provider scope, `null` when missing. */
export function scopeHost(p: PorteeSecret): string | null {
  const h = (p as { host?: unknown }).host;
  return typeof h === "string" ? h : null;
}

/** Certificate authority of a provider scope: `system` or a hexadecimal SHA-256 fingerprint. */
const AUTHORITY_RE = /^(?:system|[0-9a-f]{64})$/u;

/** Certificate authority (registered `ca_pem`) in the form of the scope: `system` when empty, else its SHA-256 fingerprint. */
export function authorityFingerprint(caPem: string): string {
  return caPem === "" ? "system" : createHash("sha256").update(caPem, "utf8").digest("hex");
}

/** Certificate authority of an identity provider scope (`null` when absent). */
export function scopeAuthority(p: PorteeSecret): string | null {
  const a = (p as { ca?: unknown }).ca;
  return typeof a === "string" ? a : null;
}

/** Host scope: `{host: "host:port", ca?}`, explicit port. */
function hostScope(p: Record<string, unknown>): PorteeSecret {
  const raw = p["host"];
  const ca = p["ca"];
  if (Object.keys(p).some((k) => k !== "host" && k !== "ca"))
    throw scopeRefusal("Invalid scope: only 'host' and 'ca' are allowed.");
  if (ca !== undefined && (typeof ca !== "string" || !AUTHORITY_RE.test(ca)))
    throw scopeRefusal("Invalid scope: 'ca' is 'system' or a SHA-256 fingerprint.");
  if (typeof raw !== "string") throw scopeRefusal("Invalid scope: 'host' must be a host:port entry.");
  const n = exactHost(raw);
  if (n === null || !/:\d{1,5}$/u.test(n))
    throw scopeRefusal("Invalid scope: the host is host:port with an explicit port.");
  return { host: n, ...(ca === undefined ? {} : { ca }) } as unknown as PorteeSecret;
}

/** Scope validated and normalized by kind; a token has no scope, except the image engine key (exact origins) and the `auth-*` secrets (hosts and ports). */
export function normalizeScope(kind: GenreSecret, raw: unknown, holder?: Holder): PorteeSecret {
  const obj: unknown = raw === undefined && kind === "token" ? {} : raw;
  if (typeof obj !== "object" || obj === null || Array.isArray(obj))
    throw scopeRefusal("Invalid scope: an object is expected.");
  const p = obj as Record<string, unknown>;
  const keys = Object.keys(p);
  if (kind === "token" && tokenHasHosts(holder)) return hostScope(p);
  if (byOrigins(kind) || (kind === "token" && keys.length > 0 && tokenHasOrigins(holder))) {
    const rawOrigins = p["origins"];
    if (keys.length !== 1 || !Array.isArray(rawOrigins) || rawOrigins.length === 0)
      throw scopeRefusal(
        "Invalid scope: 'origins' must list one or more exact origins (scheme://host[:port]).",
      );
    const origins: string[] = [];
    for (const o of rawOrigins) {
      const n = typeof o === "string" ? scopeOrigin(o) : null;
      if (n === null)
        throw scopeRefusal(
          "Invalid scope: each origin is http(s)://host[:port], without user, path, query or fragment.",
        );
      if (!origins.includes(n)) origins.push(n);
    }
    if (origins.length > ORIGINES_SECRET_MAX)
      throw scopeRefusal(`Invalid scope: ${ORIGINES_SECRET_MAX} origins at most.`);
    return { origins: origins };
  }
  if (kind === "git") {
    const hostName = typeof p["host"] === "string" ? exactHost(p["host"]) : null;
    const rawPath = p["path"];
    const repoPath = rawPath === undefined ? "" : typeof rawPath === "string" ? typedPath(rawPath) : null;
    if (hostName === null || repoPath === null || keys.some((k) => k !== "host" && k !== "path"))
      throw scopeRefusal(
        "Invalid scope: 'host' is a git host name with an optional port, 'path' an optional organization or repository path.",
      );
    return repoPath === "" ? { host: hostName } : { host: hostName, path: repoPath };
  }
  if (kind === "llm") {
    const id = p["connector_id"];
    if (keys.length !== 1 || typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0)
      throw scopeRefusal("Invalid scope: 'connector_id' is the id of an LLM connector.");
    return { connector_id: id };
  }
  if (kind === "mcp") {
    const serverId = typeof p["server"] === "string" ? p["server"].trim() : "";
    if (keys.length !== 1 || !SERVER_ID.test(serverId))
      throw scopeRefusal("Invalid scope: 'server' is the id of an MCP server.");
    return { server: serverId };
  }
  if (keys.length !== 0) throw scopeRefusal("Invalid scope: a token has no scope ({}).");
  return {};
}

/** The new scope gives access to a target the old one did not cover (origin added, other host or git path outside the old one, other connector or server). */
export function widensScope(kind: GenreSecret, before: PorteeSecret, after: PorteeSecret): boolean {
  if (byOrigins(kind)) {
    const previous = new Set(listOrigins(before));
    return listOrigins(after).some((o) => !previous.has(o));
  }
  if (kind === "git") {
    const a = gitScope(before);
    const b = gitScope(after);
    return a.host !== b.host || !pathCovers(a.path, b.path);
  }
  return JSON.stringify(before) !== JSON.stringify(after);
}

export function listOrigins(p: PorteeSecret): string[] {
  const o = (p as { origins?: unknown }).origins;
  return Array.isArray(o) ? o.filter((x): x is string => typeof x === "string") : [];
}

/** Complete policy: defaults, then the stored policy, then the supplied fields (validated by the contract). */
export function mergePolicy(
  base: PolitiqueSecret,
  partial: Partial<PolitiqueSecret> | undefined,
): PolitiqueSecret {
  return { ...POLITIQUE_SECRET_DEFAUT, ...base, ...(partial ?? {}) };
}

/** `confirm_first_use` is not applied to resolution yet: asking for it is refused until it is. */
export function requireApplicablePolicy(partial: Partial<PolitiqueSecret> | undefined): void {
  if (partial?.confirm_first_use === true)
    throw new ErreurSecret(422, "secret_meta_invalid", "confirm_first_use is not supported yet.");
}

/** Username (not secret): blanks removed, empty = none; 256 characters at most, no control character. */
export function validateUsername(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const v = typeof raw === "string" ? raw.trim() : null;
  if (v === null || v.length > USERNAME_MAX || CONTROL_CHAR.test(v))
    throw new ErreurSecret(422, "secret_request_invalid", "Invalid username.");
  return v || null;
}

/** Write-only value: non-empty, well-formed, bounded text. */
export function validateValue(raw: unknown): string {
  if (typeof raw !== "string" || raw === "")
    throw new ErreurSecret(422, "secret_value_required", "A secret value is required.");
  if (raw.length > VALEUR_SECRET_MAX || !raw.isWellFormed())
    throw new ErreurSecret(
      422,
      "secret_value_invalid",
      `Invalid secret value: ${VALEUR_SECRET_MAX} characters at most.`,
    );
  return raw;
}

/** Non-secret metadata: a JSON object of 4 KiB at most. */
export function validateMeta(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) return {};
  const ok = typeof raw === "object" && !Array.isArray(raw);
  if (!ok || JSON.stringify(raw).length > META_MAX)
    throw new ErreurSecret(422, "secret_meta_invalid", "Invalid meta: a JSON object of 4 KiB at most.");
  return raw as Record<string, unknown>;
}

/** Stored JSON object, `{}` when unreadable. */
export function parseJsonObject(text: unknown): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(typeof text === "string" ? text : "{}");
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return {};
  }
}

/** Stored policy, unreadable fields replaced by the defaults. */
export function readPolicy(text: unknown): PolitiqueSecret {
  const p = parseJsonObject(text);
  const d = POLITIQUE_SECRET_DEFAUT;
  const bool = (k: keyof PolitiqueSecret, fallback: boolean): boolean =>
    typeof p[k] === "boolean" ? (p[k] as boolean) : fallback;
  return {
    subagents: bool("subagents", d.subagents),
    routines: bool("routines", d.routines),
    confirm_first_use: bool("confirm_first_use", d.confirm_first_use),
    tls: p["tls"] === "insecure" ? "insecure" : "strict",
  };
}

/** Columns bound to the ciphertext, as stored: changing them without the key makes the secret undecryptable. */
export interface BoundColumns {
  scope_json: string;
  policy_json: string;
  state: string;
  version: number;
  username: string | null;
}

/** AAD of a secret: owner (0 = instance), kind, name and SHA-256 of the JSON of the bound columns (scope, policy, state, version, username); any write to one of them re-encrypts. */
export function secretAad(
  owner: number | null,
  kind: GenreSecret,
  name: string,
  bound: BoundColumns,
): string {
  const columns = [
    bound.scope_json,
    bound.policy_json,
    bound.state,
    Number(bound.version),
    bound.username ?? null,
  ];
  const fingerprint = createHash("sha256").update(JSON.stringify(columns), "utf8").digest("hex");
  return `vault|v2|${owner ?? 0}|${kind}|${name}|${fingerprint}`;
}
