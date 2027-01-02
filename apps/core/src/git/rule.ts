// SPDX-License-Identifier: MIT
/** apps/core/src/git/rule.ts — Git rule of an account's network profile, read by the core: servers chosen by the administrator, scopes of the account's Git accounts. */
import { readUserSettings } from "@elpis/auth";
import { serverKey } from "@elpis/common/repo-url";
import type { Base } from "@elpis/db";
import { chargerConfigBac, profileGitRule, profilParId } from "@elpis/sandbox/shared";
import type { GitRule, GitScope, ProfilReseau } from "@elpis/sandbox/shared";

import { accountRules, networkProfileId } from "../accounts/rights";
import { listConnectorScopes } from "./connectors";

async function accountProfile(base: Base, uid: number): Promise<ProfilReseau> {
  const { network_profile_id: chosen } = await readUserSettings(base, uid);
  return profilParId(chargerConfigBac(), networkProfileId(await accountRules(base, uid), chosen));
}

/** Git rule of the account, as the relay applies it. */
export async function accountGitRule(base: Base, uid: number): Promise<GitRule> {
  return profileGitRule(await accountProfile(base, uid), () => listConnectorScopes(base, uid));
}

/** Git servers the administrator chose for the account's network profile; `null`: the rule does not bound the servers. */
export async function profileServers(base: Base, uid: number): Promise<readonly GitScope[] | null> {
  const rule = await profileGitRule(await accountProfile(base, uid), () => Promise.resolve([]));
  return rule.access === "servers" ? rule.scopes : null;
}

/** A Git account on `host` would be usable by the relay: the rule does not bound the servers, or one of them is this host (default port written or not). */
export async function serverAllowed(base: Base, uid: number, host: string): Promise<boolean> {
  const servers = await profileServers(base, uid);
  return servers === null || servers.some((s) => serverKey(s.host) === serverKey(host));
}
