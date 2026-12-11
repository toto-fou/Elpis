// SPDX-License-Identifier: MIT
/** apps/core/src/llm/relecture-moteur.ts — the console's process rereads the built-in engine from config.json (its own settings date from its start, and the console restarts main only): what was probed of a previous engine is forgotten. */
import { config, reloadEngineConfigFromDisk } from "@elpis/config";

import { invalidateCache as oublierFenetres } from "./fenetre-contexte";
import { invalidate as oublierCapacites } from "./providers/llama-capacites";
import { invalidateStatuses } from "./providers/llama-modeles";
import { oublierSondes } from "./sonde-moteur";

const empreinte = (): readonly string[] => [
  config.LLAMA_URL,
  config.LLAMA_PROVIDER_TYPE,
  config.LLAMA_API_KEY,
  config.LLAMA_MODEL,
];

/** Rereads the built-in engine's address, type, key and model once config.json changed; a change forgets the probes, capabilities and model statuses of the previous one. */
export function relireMoteurIntegre(): void {
  const avant = empreinte();
  if (!reloadEngineConfigFromDisk()) return;
  if (empreinte().every((v, i) => v === avant[i])) return;
  oublierSondes();
  oublierCapacites();
  invalidateStatuses();
  oublierFenetres();
}
