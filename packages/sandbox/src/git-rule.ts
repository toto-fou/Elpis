// SPDX-License-Identifier: MIT
/** packages/sandbox/src/git-rule.ts — Git rule of a network profile (scopes, server key, repository coverage), pure functions without agent or relay (shared leaf). */
import { warnNameOnly } from "@elpis/common";

import type { ProfilReseau } from "./profils";
import { parseRepoUrl, RelayRefused } from "./repo-url";

/** Scope of a Git account or a chosen server: `host[:port]` the relay joins, organization or repository path (`""`: the whole server), compared ignoring case unless `exact` (generic service). */
export interface GitScope {
  readonly host: string;
  readonly path: string;
  readonly exact?: boolean;
}

/** Git rule of a sandbox's network profile: every repository, or those a scope covers (servers chosen by the administrator, Git accounts of the user). */
export type GitRule =
  | { readonly access: "all" }
  | { readonly access: "servers" | "accounts"; readonly scopes: readonly GitScope[] };

/** Scope of a chosen server (`host[:port][/path]`, already normalized). */
function serverScope(server: string): GitScope {
  const slash = server.indexOf("/");
  return slash < 0
    ? { host: server, path: "" }
    : { host: server.slice(0, slash), path: server.slice(slash + 1), exact: true };
}

/** Git rule of a profile; "accounts": scopes of the user's Git accounts, read by `accountScopes` (none on failure). */
export async function profileGitRule(
  profile: Pick<ProfilReseau, "git_access" | "git_servers">,
  accountScopes: () => Promise<readonly GitScope[]>,
): Promise<GitRule> {
  if (profile.git_access === "all") return { access: "all" };
  if (profile.git_access === "servers")
    return { access: "servers", scopes: profile.git_servers.map(serverScope) };
  let scopes: readonly GitScope[];
  try {
    scopes = await accountScopes();
  } catch {
    scopes = [];
  }
  return { access: "accounts", scopes };
}

const SIMPLE_SEGMENT = /^[A-Za-z0-9._~-]+$/u;

/** `host[:port]` of a Git server, lowercased and without the scheme's default port (443 for HTTPS, 80 for HTTP; without a scheme, either). */
export function gitServerKey(key: string, scheme?: "http" | "https"): string {
  const t = key.toLowerCase();
  const m = /^(.+):(443|80)$/u.exec(t);
  if (m === null) return t;
  return scheme === undefined || scheme === (m[2] === "443" ? "https" : "http") ? (m[1] ?? t) : t;
}

/** The repository `url` is covered by the rule: same `host[:port]` the relay joins (default port written or not) and, for a scope with a path, a path of simple segments equal to it or below it (segment boundary; ignoring case unless the scope is `exact`). */
export function ruleCovers(rule: GitRule, url: string): boolean {
  if (rule.access === "all") return true;
  let base: string;
  let repo: string;
  try {
    [base, repo] = parseRepoUrl(url);
  } catch (e) {
    if (!(e instanceof RelayRefused)) warnNameOnly("[git] repository url not parsed, not covered", e);
    return false;
  }
  const scheme = base.startsWith("https://") ? "https" : "http";
  const host = gitServerKey(base.slice(scheme.length + 3), scheme);
  const path = repo.replace(/^\/+/u, "");
  const simple = path.split("/").every((x) => SIMPLE_SEGMENT.test(x) && x !== "." && x !== "..");
  return rule.scopes.some((s) => {
    if (gitServerKey(s.host, scheme) !== host) return false;
    if (s.path === "") return true;
    if (!simple) return false;
    const [scope, read] = s.exact ? [s.path, path] : [s.path.toLowerCase(), path.toLowerCase()];
    return read === scope || read.startsWith(`${scope}/`);
  });
}
