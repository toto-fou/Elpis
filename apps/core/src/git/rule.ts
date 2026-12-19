// SPDX-License-Identifier: MIT
/** apps/core/src/git/rule.ts — Git rule of an account's network profile, read by the core: servers chosen by the administrator, scopes of the account's Git accounts. */
import { readUserSettings } from "@elpis/auth";
import { chargerConfigBac, profilParId } from "@elpis/sandbox/shared";
import type { ProfilReseau } from "@elpis/sandbox/shared";
import type { Base } from "@elpis/db";
import { gitServerKey, profileGitRule } from "@elpis/sandbox/shared";
import type { GitRule } from "@elpis/sandbox/shared";

import { resolveNetworkProfileId } from "../relay/identite";
import { listConnectorScopes } from "./connectors";

async function accountProfile(base: Base, uid: number): Promise<ProfilReseau> {
  return profilParId(chargerConfigBac(), resolveNetworkProfileId(await readUserSettings(base, uid)));
}

/** Git rule of the account, as the relay applies it. */
export async function accountGitRule(base: Base, uid: number): Promise<GitRule> {
  return profileGitRule(await accountProfile(base, uid), () => listConnectorScopes(base, uid));
}

/** Git servers the account's network profile allows ("chosen servers" rule, host and path); `null`: the rule does not bound the servers. */
export async function profileServers(
  base: Base,
  uid: number,
): Promise<{ host: string; path: string }[] | null> {
  const profile = await accountProfile(base, uid);
  if (profile.git_access !== "servers") return null;
  return profile.git_servers.map((s) => {
    const slash = s.indexOf("/");
    return slash < 0 ? { host: s, path: "" } : { host: s.slice(0, slash), path: s.slice(slash + 1) };
  });
}

/** A Git account on `host` would be usable by the relay: the rule does not bound the servers, or one of them is this host (default port written or not). */
export async function serverAllowed(base: Base, uid: number, host: string): Promise<boolean> {
  const servers = await profileServers(base, uid);
  return servers === null || servers.some((s) => gitServerKey(s.host) === gitServerKey(host));
}
