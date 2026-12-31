// SPDX-License-Identifier: MIT
/** packages/sandbox/src/montages.ts — mounts of the agent and the Git relay in the container. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { realpathLenient } from "@elpis/common";
import { racineDepot } from "@elpis/config";

/** The agent's folder, mounted read-only. */
export const AGENT_MOUNT = "/opt/elpis/agent";
export const AGENT_SOCKET = "/run/elpis/agent.sock";
/** `<SANDBOX_DIR>/.elpis-relay`: sockets of the host's Git relay. */
export const RELAY_DIR = ".elpis-relay";
/** The same folder as the agent sees it (services/sandbox-agent/server.py). */
export const RELAY_MOUNT = "/run/elpis-relay";
/** `<SANDBOX_DIR>/.elpis-net/<account id>`: sockets of the relays of one account, which its container only reads. */
export const NET_DIR = ".elpis-net";
export const NET_MOUNT = "/run/elpis-net";

/** Test override of the agent's folder (`null`: the one of the repository). */
export const mountSettings: { agentDir: string | null } = { agentDir: null };

/** Resolved folder of `services/sandbox-agent/` (label `elpis.agent`). */
export function agentDir(): string {
  return mountSettings.agentDir ?? realpathLenient(path.posix.join(racineDepot(), "services/sandbox-agent"));
}

/** 12 hex of the SHA-256 of the agent's path; a change recreates the containers. */
export function agentFingerprint(): string {
  return createHash("sha256").update(agentDir(), "utf8").digest("hex").slice(0, 12);
}

/** Start script of the container, in the agent's folder (mounted read-only). */
export const START_SCRIPT = `${AGENT_MOUNT}/start.sh`;

/** Label `elpis.entry`: 12 hex of the SHA-256 of what runs from the start of the container, its start script and its forwarder; a change recreates the containers, their absence throws. */
export function startScriptFingerprint(): string {
  const hash = createHash("sha256");
  for (const name of ["start.sh", "egress.py"]) hash.update(readFileSync(path.posix.join(agentDir(), name)));
  return hash.digest("hex").slice(0, 12);
}
