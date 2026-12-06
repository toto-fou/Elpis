// SPDX-License-Identifier: MIT
/** packages/sandbox/src/montages.ts — mounts of the agent and the Git relay in the container (agent_client.py), shared by the host and the Python services. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { realpathLenient } from "@elpis/common";
import { racineDepot } from "@elpis/config";

/** `AGENT_DIR` monté en lecture seule. */
export const AGENT_MOUNT = "/opt/elpis/agent";
/** `<P>/.elpis-agent`, monté sur `/run/elpis`. */
export const AGENT_RUN_DIR = ".elpis-agent";
export const AGENT_SOCKET = "/run/elpis/agent.sock";
/** `<SANDBOX_DIR>/.elpis-relay` : sockets du relais Git de l'hôte. */
export const RELAY_DIR = ".elpis-relay";
/** `RELAIS_DOSSIER` de agent/server.py. */
export const RELAY_MOUNT = "/run/elpis-relay";

/** Surcharge de test du dossier de l'agent (`null` : celui du dépôt). */
export const reglagesMontages: { agentDir: string | null } = { agentDir: null };

/** `AGENT_DIR` : dossier résolu de `services/sandbox-agent/` (étiquette `elpis.agent`). */
export function agentDir(): string {
  return (
    reglagesMontages.agentDir ?? realpathLenient(path.posix.join(racineDepot(), "services/sandbox-agent"))
  );
}

/** `_AGENT_EMPREINTE` : 12 hex du SHA-256 du chemin de l'agent ; le changer fait recréer les conteneurs. */
export function agentEmpreinte(): string {
  return createHash("sha256").update(agentDir(), "utf8").digest("hex").slice(0, 12);
}

/** Script de démarrage du conteneur, dans le dossier de l'agent (monté en lecture seule). */
export const SCRIPT_DEMARRAGE = `${AGENT_MOUNT}/demarrage.sh`;

/** Étiquette `elpis.entry` : 12 hex du SHA-256 du script de démarrage ; le changer fait recréer les conteneurs, son absence lève. */
export function empreinteDemarrage(): string {
  return createHash("sha256")
    .update(readFileSync(path.posix.join(agentDir(), "demarrage.sh")))
    .digest("hex")
    .slice(0, 12);
}
