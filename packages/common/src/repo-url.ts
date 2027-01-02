// SPDX-License-Identifier: MIT
/** packages/common/src/repo-url.ts — address of a Git repository and what a Git account applies to (a server, an organization or a repository on it), read the same way by the interface, the core and the tool host (no Node import). */
import { trimChars, trimEndChars } from "./text-slicing";
import { trimWhiteSpace } from "./white-space";

/** Ends of the names only a local network serves. */
export const INTERNAL_SUFFIXES = [".local", ".internal", ".lan", ".home", ".corp", ".intranet"] as const;
const PRIVATE_ADDRESS =
  /^(?:(?:(?:0|10|127)\.\d{1,3}|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d{1,3}){2}$|\[(?:::1?\]|f[cd]|fe[89ab]))/u;

/** A server of the local network, where plain http is usual: a name without a dot or with an internal suffix, or a private address. */
export function isLocalServer(host: string): boolean {
  const name = host.trim().toLowerCase().replace(/:\d+$/u, "");
  const named = /^[a-z][\w-]*$/u.test(name) || INTERNAL_SUFFIXES.some((s) => name.endsWith(s));
  return named || PRIVATE_ADDRESS.test(name);
}

/** Credentials would go in the clear to a public server: refused, unless the API of the account that holds them is itself over http. */
export function refusedInClear({ scheme, host }: Pick<RepoUrl, "scheme" | "host">, apiBase = ""): boolean {
  return scheme === "http" && !isLocalServer(host) && !apiBase.startsWith("http://");
}

const PLAIN_SEGMENT = /^[A-Za-z0-9._~-]+$/u;
const PATH_MAX = 200;
const SEGMENTS_MAX = 8;

/** The path if a scope can be compared with it (plain segments, no slash at either end nor final `.git`), `null` otherwise. */
function plainPath(path: string): string | null {
  const plain = path.split("/").every((s) => PLAIN_SEGMENT.test(s) && s !== "." && s !== "..");
  return path === "" || (plain && !/\.git$/iu.test(path)) ? path : null;
}

/** Path of an organization or a repository as typed: spaces and slashes at both ends and a final `.git` removed; empty: the whole server; `null` if it cannot be read, or is beyond the limits of a scope. */
export function typedPath(raw: string): string | null {
  const path = plainPath(trimChars(raw, " /").replace(/\.git$/u, ""));
  return path !== null && path.length <= PATH_MAX && path.split("/").length <= SEGMENTS_MAX ? path : null;
}

/** An `http` or `https` address, of a repository or of its server alone. */
export interface RepoUrl {
  readonly scheme: "http" | "https";
  /** `host[:port]` a connection joins: lower case, without the default port of the scheme. */
  readonly host: string;
  /** Repository on that server, without slash at either end nor final `.git`; empty: the server alone. */
  readonly repo: string;
  /** `repo` as a scope compares it, `null` when it is not made of plain segments. */
  readonly path: string | null;
  /** A user name or a token is written in the address. */
  readonly credentials: boolean;
  /** The address without them, host in shape: what git is given. */
  readonly url: string;
}

const ADDRESS = /^(https?):\/\/(?:([^/]*)@)?([^@/%]+)(\/.*)?$/iu;
const DOT_SEGMENT = /\/(?:\.|%2e){1,2}(?:\/|$)/iu;

/** Reads a repository address; `null` for another scheme, a query, a fragment, a dot segment, a blank, or a host written in another form than the one joined (`0x7f.1`). */
export function readRepoUrl(text: string): RepoUrl | null {
  const typed = text.trim();
  const m = /[\s\\?#\p{Cc}]/u.test(typed) ? null : ADDRESS.exec(typed);
  if (m === null) return null;
  const [, name = "", user = "", server = "", rest = ""] = m;
  const scheme = name.toLowerCase() === "http" ? "http" : "https";
  if (!URL.canParse(`${scheme}://${server}`) || DOT_SEGMENT.test(rest)) return null;
  const { host, hostname } = new URL(`${scheme}://${server}`);
  // Two forms of one host: an IPv6 address shortened, an international name in its `xn--` form.
  const same = server.replace(/:\d*$/u, "").toLowerCase() === hostname || /^\[|\bxn--/u.test(hostname);
  if (!same) return null;
  const path = trimEndChars(rest, "/");
  const repo = path.replace(/\.git$/u, "").slice(1);
  const credentials = user !== "" && user !== ":";
  return { scheme, host, repo, path: plainPath(repo), credentials, url: `${scheme}://${host}${path}` };
}

/** Folder a clone of a repository goes to: its last segment, without the leading dot that would hide it. */
export const cloneFolder = (repo: string): string => (repo.split("/").at(-1) ?? "").replace(/^\.+/u, "");

const SSH = /^(?:ssh:\/\/(?:[^@/]*@)?([^@/:]+)(?::\d+)?\/|[^@/:\s]+@([^@/:]+):\/?)(.+)$/iu;

/** The web address of the repository an SSH address names (`git@host:owner/repo`, `ssh://git@host:22/owner/repo`); any other text as it is. */
export function webAddress(text: string): string {
  const m = SSH.exec(text.trim());
  return m === null ? text : `https://${m[1] ?? m[2] ?? ""}/${m[3] ?? ""}`;
}

/** Server, organization or repository as typed (`host[:port][/path]`) or pasted (an address, SSH included); `null` if it cannot be read. */
export function readScope(text: string): { host: string; path: string } | null {
  const address = webAddress(text);
  const r = readRepoUrl(address.includes("://") ? address : `https://${trimChars(address, " /")}`);
  return r === null || r.path === null ? null : { host: r.host, path: r.path };
}

const GIT_HOST =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::[1-9][0-9]{0,4})?$/u;

/** Git server of a network profile in shape: `host[:port]`, whole or limited to an organization (`host[:port]/organization[/…]`); `null` if it cannot be read. */
export function gitServerOf(text: string): string | null {
  const typed = trimEndChars(trimWhiteSpace(text).replace(/^https?:\/\//iu, ""), "/").replace(/\.git$/iu, "");
  const [server = "", ...path] = typed.split("/");
  const host = server.toLowerCase();
  if (!GIT_HOST.test(host) || Number(/:(\d+)$/u.exec(host)?.[1] ?? 0) > 65535) return null;
  return path.every((x) => PLAIN_SEGMENT.test(x) && x !== "." && x !== "..")
    ? [host, ...path].join("/")
    : null;
}

/** `host[:port]` of a server in lower case, without the default port of the scheme (of either one without a scheme). */
export function serverKey(host: string, scheme?: RepoUrl["scheme"]): string {
  const ports = scheme === undefined ? "80|443" : scheme === "https" ? "443" : "80";
  return host.toLowerCase().replace(new RegExp(`:(?:${ports})$`, "u"), "");
}

/** Type of the forge a public name tells (GitLab also on a server called after it); `null` when it tells nothing. */
export function forgeOfHost(host: string): "github" | "gitlab" | "bitbucket-cloud" | null {
  const name = host.toLowerCase();
  if (name === "github.com") return "github";
  if (name === "bitbucket.org") return "bitbucket-cloud";
  return name.includes("gitlab") ? "gitlab" : null;
}

const API_PATHS: Readonly<Record<string, string>> = {
  github: "/api/v3",
  gitlab: "/api/v4",
  gitea: "/api/v1",
  "bitbucket-server": "/rest/api/1.0",
};

/** Address of the API of a forge on its server; empty for a generic service. */
export function forgeApi(type: string, { scheme, host }: Pick<RepoUrl, "scheme" | "host">): string {
  if (type === "github" && host === "github.com") return "https://api.github.com";
  if (type === "bitbucket-cloud") return "https://api.bitbucket.org/2.0";
  const path = Object.hasOwn(API_PATHS, type) ? API_PATHS[type] : undefined;
  return path === undefined ? "" : `${scheme}://${host}${path}`;
}

/** A path covers a repository: the whole server, the same path or one of its parents; a repository that cannot be read, only the whole server. */
export function pathCovers(scope: string, path: string | null): boolean {
  return scope === "" || path === scope || (path ?? "").startsWith(`${scope}/`);
}

/** Path as an account of this type compares it: the forges ignore case, a generic service does not. */
export function pathForType(path: string, type: string | undefined): string {
  return type === "generic" ? path : path.toLowerCase();
}

/** What a Git account applies to: its server, its path there (empty: all of it; `null`: nothing yet), compared according to its type. */
export interface AccountScope {
  readonly host: string;
  readonly path: string | null;
  readonly provider_type?: string | undefined;
}

/** What an account is looked up with. */
type RepoPlace = Pick<RepoUrl, "scheme" | "host" | "path">;

/** Accounts of the repository's server that have a scope. */
export function ofServer<C extends AccountScope>(accounts: readonly C[], { scheme, host }: RepoPlace): C[] {
  return accounts.filter((c) => c.path !== null && serverKey(c.host, scheme) === host);
}

/** The most precise account covering a repository; one whose path cannot be read has an account only when none of its server is limited to a path. */
export function coveringAccount<C extends AccountScope>(accounts: readonly C[], r: RepoPlace): C | undefined {
  const { path } = r;
  const candidates = ofServer(accounts, r);
  if (path === null && candidates.some((c) => c.path)) return undefined;
  const size = (c: C): number => c.path?.length ?? 0;
  return candidates
    .filter((c) => pathCovers(c.path ?? "", path && pathForType(path, c.provider_type)))
    .sort((a, b) => size(b) - size(a))[0];
}

/** Scope where credentials typed for a repository are saved, in the case of its address: the requested one; without a request, the one of the account with a path covering it, the whole server when no account covers it, or the parent of the repository when an account holds the whole server; `null` (saved nowhere) when the requested one does not cover it, when it cannot be read and its server has an account, or beyond the limits of a scope. */
export function credentialScope(
  accounts: readonly AccountScope[],
  r: RepoPlace,
  requested?: string | null,
): string | null {
  const segments = (r.path ?? "").split("/");
  if (typeof requested === "string") {
    const wanted = typedPath(requested)?.toLowerCase();
    if (wanted === undefined || !pathCovers(wanted, r.path && r.path.toLowerCase())) return null;
    return segments.slice(0, wanted ? wanted.split("/").length : 0).join("/");
  }
  if (r.path === null) return ofServer(accounts, r).length > 0 ? null : "";
  const account = coveringAccount(accounts, r);
  if (account === undefined) return "";
  const size = account.path ? account.path.split("/").length : Math.max(1, segments.length - 1);
  return typedPath(segments.slice(0, size).join("/"));
}
