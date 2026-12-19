// SPDX-License-Identifier: MIT
/** packages/sandbox/src/repo-url.ts — parsing of a Git repository URL (`parseRepoUrl`) and refusal before any transfer (`RelayRefused`), without network access (shared leaf). */
import { domainToASCII } from "node:url";

import { adresseIpOuNul, hostname, port, urlsplit, trimEndChars } from "@elpis/common";
import type { UrlDecoupee } from "@elpis/common";

/** Network operation refused before any transfer (URL, scheme, repository). */
export class RelayRefused extends Error {
  override readonly name = "RelayRefused";
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const FORBIDDEN_SEGMENT = /(^|\/)(\.|\.\.|%2e|%2e%2e|\.%2e|%2e\.)(\/|$)/iu;

/** The (`scheme://host[:port]`, repository, origin as written in the URL) of a repository URL, or `RelayRefused`. */
export function parseRepoUrl(url: string): [string, string, string] {
  let p: UrlDecoupee;
  let n: number | null;
  try {
    p = urlsplit((url || "").trim());
    n = port(p);
  } catch {
    throw new RelayRefused("malformed_url", "malformed repository URL");
  }
  if (p.scheme !== "http" && p.scheme !== "https")
    throw new RelayRefused(
      "scheme_not_relayed",
      `scheme '${p.scheme || "?"}': only Git over HTTP(S) goes through the relay.`,
    );
  const at = p.netloc.lastIndexOf("@");
  const userinfo = at >= 0 ? p.netloc.slice(0, at) : null;
  const colon = userinfo === null ? -1 : userinfo.indexOf(":");
  const hasCredentials =
    userinfo !== null &&
    Boolean(colon >= 0 ? userinfo.slice(0, colon) || userinfo.slice(colon + 1) : userinfo);
  const host = hostname(p);
  if (hasCredentials || !host || p.query || p.fragment)
    throw new RelayRefused("malformed_url", "invalid repository URL (credentials, query or host)");
  let repo = trimEndChars(p.path, "/");
  if (repo.endsWith(".git")) repo = repo.slice(0, -4);
  if (!repo || FORBIDDEN_SEGMENT.test(repo) || /[\\\0\r\n\t ]/u.test(repo))
    throw new RelayRefused("malformed_url", "invalid repository path");
  let h = host.toLowerCase();
  h = h.includes(":") ? `[${h}]` : h;
  const netloc = n ? `${h}:${n}` : h;
  const base = `${p.scheme}://${netloc}`;
  if (!sameTarget(base, host.toLowerCase(), n || (p.scheme === "https" ? 443 : 80)))
    throw new RelayRefused("malformed_url", "invalid repository URL (credentials, query or host)");
  return [base, repo, `${p.scheme}://${p.netloc}/`];
}

/** undici reads `base` as WHATWG: it must find the same host (same IP if any) and port, or the DNS pinning would be bypassed. */
function sameTarget(base: string, host: string, wantedPort: number): boolean {
  if (!URL.canParse(base)) return false;
  const w = new URL(base);
  const whatwgHost = w.hostname.startsWith("[") ? w.hostname.slice(1, -1) : w.hostname;
  const a = adresseIpOuNul(host);
  const b = adresseIpOuNul(whatwgHost);
  const sameHost =
    a !== null || b !== null
      ? a !== null && b !== null && a.version === b.version && a.valeur === b.valeur
      : whatwgHost === host ||
        ([...host].some((c) => c.charCodeAt(0) > 0x7f) &&
          !/[%\s]/u.test(host) &&
          domainToASCII(host) === whatwgHost);
  const defaultPort = w.protocol === "https:" ? 443 : 80;
  return sameHost && (w.port ? Number(w.port) : defaultPort) === wantedPort;
}
