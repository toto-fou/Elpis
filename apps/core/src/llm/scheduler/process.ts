// SPDX-License-Identifier: MIT
/** apps/core/src/llm/scheduler/process.ts — the chat's model-loading state (`queue_status`), read from the inventory of an engine that loads its models on demand. */
import { bestEffort } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config } from "@elpis/config";

import { getLlamaCapabilities } from "../capacites";
import { currentTarget } from "../cible";
import { modelStatuses } from "../providers/llama-modeles";
import { currentEngine, useEngine } from "../moteurs";
import type { EngineRef } from "../moteurs";
import { construireEtat, DEFAULT_ESTIMATE_MS } from "./etat";

/** `loading` when the router has not loaded this model (inventory cached 3 s); an engine that does not load models on demand is ready. */
export async function etatFile(
  model: string | null | undefined,
  engine: EngineRef = currentEngine(),
): Promise<Dict> {
  if (!engine.profil.capacites.chargement) return { kind: "ready", model: model || "" };
  const statuts = await bestEffort("[llm] model inventory read", () =>
    useEngine(engine, () => modelStatuses()),
  );
  const charge = engine.isBuiltin ? getLlamaCapabilities()["loaded_model"] : null;
  return {
    ...construireEtat({
      model: model || currentTarget().model || config.LLAMA_MODEL || "default",
      exclModel: null,
      exclCount: 0,
      statuts: statuts ?? null,
      chargeConnu: typeof charge === "string" && charge !== "" ? charge : null,
      actifs: 0,
      enAttente: 0,
      plein: false,
      dureeUnitaire: 0,
      dureeChargement: DEFAULT_ESTIMATE_MS,
    }),
  };
}
