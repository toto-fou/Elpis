// SPDX-License-Identifier: MIT
/** packages/sandbox/src/registre.ts — the process's sandboxes by account. */
import { realpathLenient } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { usernameFor } from "@elpis/security";

import type { AgentBac } from "./agent";
import { loadAdminConfig, UserSandbox } from "./container";
import { ensureWorkSubdir } from "./work";

const sandboxes = new Map<string, UserSandbox>();

/** Key (id, raw name): two unresolved accounts (id 0) never share a sandbox. */
function keyOf(uid: number, username: string): string {
  return `${uid}\0${username}`;
}

/** `get_user_sandbox`: one instance per account and process (replaced when it serves another `/work`); configuration read again. */
export function getUserSandbox(uid: number, username: string, sandboxPath: string): UserSandbox {
  const known = sandboxes.get(keyOf(uid, username));
  if (known !== undefined && known.sandboxPath === sandboxPath) {
    known.cfg = loadAdminConfig();
    return known;
  }
  const sb = new UserSandbox(uid, username, sandboxPath);
  sandboxes.set(keyOf(uid, username), sb);
  return sb;
}

/** Instances forgotten: this account's only, or all of them (configuration changed). */
export function resetUserSandboxCache(uid: number | null = null): void {
  if (uid === null) sandboxes.clear();
  else for (const k of [...sandboxes.keys()]) if (k.startsWith(`${uid}\0`)) sandboxes.delete(k);
}

/** `_user_sandbox_dir`: `P/work` of the account (`P = <SANDBOX_DIR>/<safe name>`, resolved), migrated once. */
export function racineTravail(username: string): Promise<string> {
  return ensureWorkSubdir(realpathLenient(`${config.SANDBOX_DIR}/${safeSandboxName(username)}`));
}

/** `_user_sandbox_for` / `_get_sandbox_for_user`: sandbox of an account, the same for every family of the host. */
export async function bacDuCompte(uid: number, username?: string): Promise<UserSandbox> {
  const name = username ?? (await usernameFor(uid));
  return getUserSandbox(uid, name, await racineTravail(name));
}

/** `agent_for`: client of the agent that serves the account's own pages. */
export async function agentFor(uid: number): Promise<AgentBac> {
  return (await bacDuCompte(uid)).ownAgent;
}
