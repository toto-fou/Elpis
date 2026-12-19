// SPDX-License-Identifier: MIT
/** packages/sandbox/src/git-rule.ts — Git rule of a network profile (scopes, repository coverage), pure functions without agent or relay (shared leaf). */
import { forgeOfHost, pathCovers, readRepoUrl, serverKey } from "@elpis/common/repo-url";
import type { RepoUrl } from "@elpis/common/repo-url";

import type { ProfilReseau } from "./profils";

/** Scope of a Git account or a chosen server: `host[:port]`, organization or repository path (`""`: the whole server), compared ignoring case unless `exact`. */
export interface GitScope {
  readonly host: string;
  readonly path: string;
  readonly exact?: boolean;
}

/** Git rule of a sandbox's network profile: every repository, or those a scope covers (servers chosen by the administrator, Git accounts of the user). */
export type GitRule =
  | { readonly access: "all" }
  | { readonly access: "servers" | "accounts"; readonly scopes: readonly GitScope[] };

/** Scope of a chosen server (`host[:port][/path]`, already normalized); only a public forge is known to ignore case. */
function serverScope(server: string): GitScope {
  const [host = "", ...path] = server.split("/");
  return { host, path: path.join("/"), exact: forgeOfHost(host) === null };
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

/** The scope covers the repository: same server (default port written or not), and its path, the same or a parent. */
export function scopeCovers(
  { host, path, exact }: GitScope,
  r: Pick<RepoUrl, "scheme" | "host" | "path">,
): boolean {
  if (serverKey(host, r.scheme) !== r.host) return false;
  return exact ? pathCovers(path, r.path) : pathCovers(path.toLowerCase(), r.path && r.path.toLowerCase());
}

/** The repository `url` is covered by the rule. */
export function ruleCovers(rule: GitRule, url: string): boolean {
  if (rule.access === "all") return true;
  const r = readRepoUrl(url);
  return r !== null && !r.credentials && r.repo !== "" && rule.scopes.some((s) => scopeCovers(s, r));
}
