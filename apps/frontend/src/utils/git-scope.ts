// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/git-scope.ts — scope of a git account on the interface side, with the server's rules: organization or repository path, case by forge type, "host/path" input, levels offered for a repository, the account that serves a clone URL. */

/** What the scope reads of a git account: its host, its path (`""` the whole host, `null` no scope) and its forge type. */
interface ScopeAccount {
  readonly host: string;
  readonly path: string | null;
  readonly provider_type?: string | undefined;
}

const SEGMENT = /^[A-Za-z0-9._~-]+$/u;
const PATH_MAX = 200;
const SEGMENTS_MAX = 8;
const HOST = /^[^\s/?#@\\]+$/u;

/** A path already in shape: plain segments, no edge slash nor trailing `.git`, case kept; `null` otherwise. */
export function exactPath(raw: string): string | null {
  if (raw === "" || raw.length > PATH_MAX || raw.toLowerCase().endsWith(".git")) return null;
  const segments = raw.split("/");
  if (segments.length > SEGMENTS_MAX) return null;
  return segments.every((s) => SEGMENT.test(s) && s !== "." && s !== "..") ? raw : null;
}

/** Path of an organization or repository as typed (`acme`, `acme/api`): edge spaces and slashes and a trailing `.git` removed; `""`: the whole host; `null` if unreadable. */
export function repoPath(raw: string): string | null {
  let start = 0;
  let end = raw.length;
  while (start < end && (raw[start] === "/" || raw[start] === " ")) start++;
  while (end > start && (raw[end - 1] === "/" || raw[end - 1] === " ")) end--;
  let t = raw.slice(start, end);
  if (t.endsWith(".git")) t = t.slice(0, -4);
  return t === "" ? "" : exactPath(t);
}

/** A scope's path covers a repository's: the whole host, the same path or one of its parents; an unreadable repository (`null`) is covered only by the whole host. */
export function pathCovers(scope: string, path: string | null): boolean {
  if (scope === "") return true;
  return path !== null && (path === scope || path.startsWith(`${scope}/`));
}

/** Path as an account of this type compares it: case-insensitive for forges that ignore case, exact for a generic service. */
export function pathForType(path: string, type: string | undefined): string {
  return type === "generic" ? path : path.toLowerCase();
}

/** What an account applies to, as shown and typed: `host` or `host/path`. */
export function accountTarget(c: ScopeAccount): string {
  return c.path ? `${c.host}/${c.path}` : c.host;
}

/** Possible scopes for a repository, from the widest to the most precise: `""`, `acme`, `acme/api`. */
export function scopeLevels(path: string | null): string[] {
  if (!path) return [""];
  const segments = path.split("/");
  return ["", ...segments.map((_, i) => segments.slice(0, i + 1).join("/"))];
}

/** Host and path of an "Applies to" input (`host[:port][/path]`, a pasted URL is accepted); `null` if unreadable. */
export function parseScope(raw: string): { host: string; path: string } | null {
  let t = raw.trim();
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//iu.exec(t);
  if (scheme) t = t.slice(scheme[0].length);
  const slash = t.indexOf("/");
  let host = (slash < 0 ? t : t.slice(0, slash)).toLowerCase();
  const at = host.lastIndexOf("@");
  if (scheme && at >= 0) host = host.slice(at + 1);
  const path = repoPath(slash < 0 ? "" : t.slice(slash + 1));
  return host && HOST.test(host) && path !== null ? { host, path } : null;
}

/** Repository of a clone URL, read like the server: scheme, host as written (port included, lowercase), path (`null` if not made of plain segments or has only one); `served`: the server looks for an account for this address (at least an owner and a repository). */
interface RepoUrl {
  readonly scheme: "http" | "https";
  readonly host: string;
  readonly path: string | null;
  readonly served: boolean;
}

/** Repository of an `http(s)://` clone URL (scheme lowercase); path without trailing slashes nor a `.git`, nothing else; `null` if it is not such a URL. */
export function repoFromUrl(url: string): RepoUrl | null {
  const t = url.trim();
  if (!/^https?:\/\//u.test(t) || !URL.canParse(t)) return null;
  const scheme = t.startsWith("https://") ? "https" : "http";
  const afterScheme = t.slice(t.indexOf("://") + 3);
  const slash = afterScheme.search(/[/?#]/u);
  const authority = slash < 0 ? afterScheme : afterScheme.slice(0, slash);
  const host = authority.slice(authority.lastIndexOf("@") + 1).toLowerCase();
  if (!host || !HOST.test(host)) return null;
  let raw = slash < 0 || afterScheme[slash] !== "/" ? "" : afterScheme.slice(slash + 1);
  let end = raw.length;
  while (end > 0 && raw[end - 1] === "/") end--;
  raw = raw.slice(0, end);
  if (raw.endsWith(".git")) raw = raw.slice(0, -4);
  // The server looks for an account only for `owner/repository`, and reads the host after an `@` in the path: neither a repository at the host root nor such a path gets one.
  const served = raw.split("/").filter(Boolean).length >= 2 && !raw.includes("@");
  if (slash >= 0 && afterScheme[slash] !== "/") return { scheme, host, path: null, served: false };
  if (raw.includes("?") || raw.includes("#")) return { scheme, host, path: null, served };
  const path = exactPath(raw);
  return { scheme, host, path: path !== null && path.includes("/") ? path : null, served };
}

/** The most precise account covering the repository on its host: the longest path, compared by each account's type; an account without scope does not serve; an unreadable repository gets an account only if no account of the host is bound to a path; `null` if none. */
export function coveringAccount<C extends ScopeAccount>(
  accounts: readonly C[],
  host: string,
  path: string | null,
): C | null {
  const ofHost = accounts.filter((c) => c.host === host && c.path !== null);
  if (path === null && ofHost.some((c) => c.path !== "")) return null;
  let best: C | null = null;
  for (const c of ofHost) {
    const wanted = path === null ? null : pathForType(path, c.provider_type);
    if (!pathCovers(c.path ?? "", wanted)) continue;
    if (best === null || (c.path ?? "").length > (best.path ?? "").length) best = c;
  }
  return best;
}

/** Scope offered for credentials typed at clone time, like the server and in the URL's case: the one of the path account covering the repository, the whole host if no account has one, otherwise the repository's parent; `null` when the server would register nothing by default (unreadable repository, whole host already taken). */
export function scopeForCredentials(
  accounts: readonly ScopeAccount[],
  host: string,
  path: string | null,
): string | null {
  const ofHost = accounts.filter((c) => c.host === host && c.path !== null);
  if (path === null) return ofHost.some((c) => c.path === "") ? null : "";
  const covering = coveringAccount(ofHost, host, path);
  if (covering === null) return "";
  const segments = path.split("/");
  return segments.slice(0, covering.path ? covering.path.split("/").length : segments.length - 1).join("/");
}

const INTERNAL_SUFFIXES = [".local", ".internal", ".lan", ".home", ".corp", ".intranet"];
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/u;

/** Host on the local network, as the server judges it (`hostIsPrivate`): `localhost`, an internal suffix, or an IP address that is not public; port and IPv6 brackets removed. */
export function isPrivateHost(host: string): boolean {
  const raw = host.trim().toLowerCase();
  const h = raw.startsWith("[")
    ? raw.slice(1, raw.includes("]") ? raw.indexOf("]") : undefined)
    : (raw.split(":")[0] ?? "");
  if (!h) return false;
  if (h === "localhost" || INTERNAL_SUFFIXES.some((s) => h.endsWith(s))) return true;
  const v4 = IPV4.exec(h);
  if (v4) {
    const [a = 0, b = 0, c = 0] = v4.slice(1).map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  return h.includes(":") && (h === "::1" || h === "::" || /^f[cd]/u.test(h) || /^fe[89ab]/u.test(h));
}
