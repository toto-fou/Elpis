// SPDX-License-Identifier: MIT
/** packages/common/src/url.ts — `urlsplit` / `urlunsplit` URL splitting and joining (the JS URL class normalizes, this does not); where an http(s) address leads. */
import { isIP } from "node:net";

import { isAscii } from "./code-points";

export type SplitUrl = ReturnType<typeof urlsplit>;

/** Comparable host name: lower case, brackets and final dot removed (`example.com.` is `example.com`). */
export const normalHost = (h: string): string =>
  h
    .toLowerCase()
    .replace(/^\[|\]$/gu, "")
    .replace(/\.+$/u, "");

/** Where an http(s) address leads, `null` for any other text. */
export function webAddress(
  url: string,
): { readonly scheme: "http" | "https"; readonly host: string; readonly port: number } | null {
  const u = URL.parse(url);
  const scheme = u?.protocol.slice(0, -1);
  if (u === null || (scheme !== "http" && scheme !== "https")) return null;
  return { scheme, host: normalHost(u.hostname), port: Number(u.port || (scheme === "https" ? 443 : 80)) };
}

const SCHEME_CHARS = /^[A-Za-z0-9+\-.]+$/;
const USES_NETLOC = new Set([
  "",
  "ftp",
  "http",
  "gopher",
  "nntp",
  "telnet",
  "imap",
  "wais",
  "file",
  "mms",
  "https",
  "shttp",
  "snews",
  "prospero",
  "rtsp",
  "rtsps",
  "rtspu",
  "rsync",
  "svn",
  "svn+ssh",
  "sftp",
  "nfs",
  "git",
  "git+ssh",
  "ws",
  "wss",
  "itms-services",
]);

function stripLeadingC0(s: string): string {
  let i = 0;
  while (i < s.length && s.charCodeAt(i) <= 0x20) i++;
  return s.slice(i);
}

function partition(s: string, sep: string): [string, string, string] {
  const i = s.indexOf(sep);
  return i < 0 ? [s, "", ""] : [s.slice(0, i), sep, s.slice(i + sep.length)];
}

function rpartition(s: string, sep: string): [string, string, string] {
  const i = s.lastIndexOf(sep);
  return i < 0 ? ["", "", s] : [s.slice(0, i), sep, s.slice(i + sep.length)];
}

/** User name and password of a `netloc`: before the last `@`, the password after the first `:`. */
export function userInfo(netloc: string): [string | null, string | null] {
  const at = netloc.lastIndexOf("@");
  if (at < 0) return [null, null];
  const info = netloc.slice(0, at);
  const colon = info.indexOf(":");
  return colon < 0 ? [info, null] : [info.slice(0, colon), info.slice(colon + 1)];
}

/** `ipaddress.ip_address`: an IPv6 zone (`%eth0`) is accepted if non-empty and without `%`. */
function ipVersion(host: string): number {
  const i = host.indexOf("%");
  if (i < 0) return isIP(host);
  const zone = host.slice(i + 1);
  return zone && !zone.includes("%") && isIP(host.slice(0, i)) === 6 ? 6 : 0;
}

function checkBracketedHost(host: string): void {
  if (host.startsWith("v")) {
    if (!/^v[a-fA-F0-9]+\..+$/s.test(host)) throw new RangeError("IPvFuture address is invalid");
    return;
  }
  const version = ipVersion(host);
  if (version === 0) throw new RangeError(`'${host}' does not appear to be an IPv4 or IPv6 address`);
  if (version === 4) throw new RangeError("An IPv4 address cannot be in brackets");
}

function checkBracketedNetloc(netloc: string): void {
  const [before, bracket, inside] = partition(rpartition(netloc, "@")[2], "[");
  if (!bracket) return checkBracketedHost(partition(before, ":")[0]);
  if (before) throw new RangeError("Invalid IPv6 URL");
  const [host, , port] = partition(inside, "]");
  if (port && !port.startsWith(":")) throw new RangeError("Invalid IPv6 URL");
  checkBracketedHost(host);
}

function checkNetloc(netloc: string): void {
  if (!netloc || isAscii(netloc)) return;
  const n = netloc.replace(/[@:#?]/g, "");
  const normalized = n.normalize("NFKC");
  if (n === normalized) return;
  if (/[/?#@:]/.test(normalized))
    throw new RangeError(`netloc '${netloc}' contains invalid characters under NFKC normalization`);
}

/** `urlsplit(url)`; throws `RangeError` on an invalid URL. */
export function urlsplit(input: string) {
  let url = stripLeadingC0(input).replace(/[\t\r\n]/g, "");
  let scheme = "";
  let netloc = "";
  let query = "";
  let fragment = "";
  const i = url.indexOf(":");
  if (i > 0 && /^[A-Za-z]/.test(url) && SCHEME_CHARS.test(url.slice(0, i))) {
    scheme = url.slice(0, i).toLowerCase();
    url = url.slice(i + 1);
  }
  if (url.startsWith("//")) {
    const ends = ["/", "?", "#"].map((c) => url.indexOf(c, 2)).filter((p) => p >= 0);
    const end = ends.length ? Math.min(...ends) : url.length;
    netloc = url.slice(2, end);
    url = url.slice(end);
    if (netloc.includes("[") !== netloc.includes("]")) throw new RangeError("Invalid IPv6 URL");
    if (netloc.includes("[")) checkBracketedNetloc(netloc);
  }
  if (url.includes("#")) [url, , fragment] = partition(url, "#");
  if (url.includes("?")) [url, , query] = partition(url, "?");
  checkNetloc(netloc);
  return { scheme, netloc, path: url, query, fragment };
}

/** `urlunsplit((scheme, netloc, path, query, fragment))`. */
export function urlunsplit(u: SplitUrl): string {
  let url = u.path;
  if (u.netloc) {
    if (url && !url.startsWith("/")) url = "/" + url;
    url = "//" + u.netloc + url;
  } else if (url.startsWith("//")) {
    url = "//" + url;
  } else if (u.scheme && USES_NETLOC.has(u.scheme) && (!url || url.startsWith("/"))) {
    url = "//" + url;
  }
  if (u.scheme) url = u.scheme + ":" + url;
  if (u.query) url += "?" + u.query;
  if (u.fragment) url += "#" + u.fragment;
  return url;
}

function hostInfo(netloc: string): [string, string | null] {
  const info = rpartition(netloc, "@")[2];
  const [, bracket, inside] = partition(info, "[");
  let host: string;
  let port: string;
  if (bracket) {
    let rest: string;
    [host, , rest] = partition(inside, "]");
    port = partition(rest, ":")[2];
  } else {
    [host, , port] = partition(info, ":");
  }
  return [host, port ? port : null];
}

/** `.hostname` property: lowercased except the IPv6 zone identifier, `null` when empty. */
export function hostname(u: SplitUrl): string | null {
  const host = hostInfo(u.netloc)[0];
  if (!host) return null;
  const [name, percent, zone] = partition(host, "%");
  return name.toLowerCase() + percent + zone;
}

/** `.port` property: integer or `null`; throws for a non-numeric port or one outside 0–65535. */
export function port(u: SplitUrl): number | null {
  const raw = hostInfo(u.netloc)[1];
  if (raw === null) return null;
  if (!/^[0-9]+$/.test(raw)) throw new RangeError(`Port could not be cast to integer value as '${raw}'`);
  const n = Number(raw);
  if (n > 65_535) throw new RangeError("Port out of range 0-65535");
  return n;
}

/** `urllib.parse.unquote`: each run of `%XX` read as UTF-8 (an invalid sequence becomes U+FFFD); other text and a malformed `%` kept. */
export function percentDecode(text: string): string {
  if (!text.includes("%")) return text;
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/gu, (run) =>
    Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"),
  );
}

const USES_RELATIVE = new Set(["", "ftp", "http", "gopher", "nntp", "imap", "wais", "file", "https", "shttp", "mms", "prospero", "rtsp", "rtsps", "rtspu", "sftp", "svn", "svn+ssh", "ws", "wss"]); // prettier-ignore

const USES_PARAMS = new Set(["", "ftp", "hdl", "prospero", "http", "imap", "https", "shttp", "rtsp", "rtsps", "rtspu", "sip", "sips", "mms", "sftp", "tel"]); // prettier-ignore

interface ParsedUrl extends SplitUrl {
  params: string;
}

/** `urlparse(url, scheme)`: `urlsplit`, then the `;params` of the last segment. */
export function urlparse(url: string, defaultScheme = ""): ParsedUrl {
  const s = urlsplit(url);
  const scheme = s.scheme || defaultScheme;
  let path = s.path;
  let params = "";
  if (USES_PARAMS.has(scheme) && path.includes(";")) {
    const i = path.includes("/") ? path.indexOf(";", path.lastIndexOf("/")) : path.indexOf(";");
    if (i >= 0) {
      params = path.slice(i + 1);
      path = path.slice(0, i);
    }
  }
  return { ...s, scheme, path, params };
}

export function urlunparse(u: ParsedUrl): string {
  return urlunsplit({ ...u, path: u.params ? `${u.path};${u.params}` : u.path });
}

/** `urljoin`: resolves a reference against a base URL. */
export function urljoin(base: string, url: string): string {
  if (!base) return url;
  if (!url) return base;
  const b = urlparse(base);
  const u = urlparse(url, b.scheme);
  if (u.scheme !== b.scheme || !USES_RELATIVE.has(u.scheme)) return url;
  let netloc = u.netloc;
  if (USES_NETLOC.has(u.scheme)) {
    if (netloc) return urlunparse(u);
    netloc = b.netloc;
  }
  if (!u.path && !u.params) {
    return urlunparse({ ...u, netloc, path: b.path, params: b.params, query: u.query || b.query });
  }
  const baseParts = b.path.split("/");
  if (baseParts[baseParts.length - 1] !== "") baseParts.pop();
  let segments: string[];
  if (u.path.startsWith("/")) segments = u.path.split("/");
  else {
    segments = [...baseParts, ...u.path.split("/")];
    if (segments.length > 2)
      segments = [segments[0] ?? "", ...segments.slice(1, -1).filter(Boolean), segments.at(-1) ?? ""];
  }
  const resolved: string[] = [];
  for (const seg of segments) {
    if (seg === "..") resolved.pop();
    else if (seg !== ".") resolved.push(seg);
  }
  const last = segments.at(-1);
  if (last === "." || last === "..") resolved.push("");
  return urlunparse({ ...u, netloc, path: resolved.join("/") || "/" });
}
