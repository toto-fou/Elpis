// SPDX-License-Identifier: MIT
/** packages/sandbox/src/montages.ts — mounts of the agent and the Git relay in the container (agent_client.py), shared by the host and the Python services. */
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

/** Test override of the agent's folder (`null`: the one of the repository). */
export const reglagesMontages: { agentDir: string | null } = { agentDir: null };

/** Resolved folder of `services/sandbox-agent/` (label `elpis.agent`). */
export function agentDir(): string {
  return (
    reglagesMontages.agentDir ?? realpathLenient(path.posix.join(racineDepot(), "services/sandbox-agent"))
  );
}

/** 12 hex of the SHA-256 of the agent's path; a change recreates the containers. */
export function agentEmpreinte(): string {
  return createHash("sha256").update(agentDir(), "utf8").digest("hex").slice(0, 12);
}

/** Start script of the container, in the agent's folder (mounted read-only). */
export const SCRIPT_DEMARRAGE = `${AGENT_MOUNT}/demarrage.sh`;

/** Label `elpis.entry`: 12 hex of the SHA-256 of the start script; a change recreates the containers, its absence throws. */
export function empreinteDemarrage(): string {
  return createHash("sha256")
    .update(readFileSync(path.posix.join(agentDir(), "demarrage.sh")))
    .digest("hex")
    .slice(0, 12);
}
