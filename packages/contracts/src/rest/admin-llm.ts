// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-llm.ts — console: shared LLM connectors, allowed providers, engine capabilities, debuggable traffic. */
import { z } from "zod";

import { dictionnaire, entier, horodatage } from "./commun";
import { schemaConnecteurLlm, schemaPresetFournisseur, schemaRapportMoteur } from "./llm";

export const schemaReponseConnecteursPartages = z.object({
  connectors: z.array(schemaConnecteurLlm),
  presets: z.record(z.string(), schemaPresetFournisseur),
  all_provider_types: z.array(z.string()),
});
export type ReponseConnecteursPartages = z.infer<typeof schemaReponseConnecteursPartages>;

/** A shared connector takes its context window besides the account fields; an empty or `null` key keeps the stored key, a `null` text counts as empty. */
export const schemaCorpsConnecteurPartage = z.object({
  provider_type: z.string(),
  api_key: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  base_url: z.string().nullable().optional(),
  default_model: z.string().nullable().optional(),
  models_json: z.string().nullable().optional(),
  context_window: z.union([entier, z.string(), z.null()]).optional(),
});
export const schemaCorpsMajConnecteurPartage = schemaCorpsConnecteurPartage
  .partial()
  .extend({ enabled: z.boolean().optional() });

export const schemaReponseFournisseursAutorises = z.object({
  allowed: z.array(z.string()),
  cloud_provider_types: z.array(z.string()),
  presets: z.record(z.string(), schemaPresetFournisseur),
});
export const schemaCorpsFournisseursAutorises = z.object({ allowed: z.array(z.string()) });
export const schemaReponseFournisseursEcrits = z.object({
  ok: z.literal(true),
  allowed: z.array(z.string()),
});

/** Moteur intégré : dernier rapport de sonde (démarrage ou « Tester »), `null` avant la première. */
export const schemaReponseRapportMoteur = z.object({ rapport: schemaRapportMoteur.nullable() });

export const schemaReponseCapacitesLlm = z.object({ capabilities: dictionnaire });
export const schemaReponseSondeCapacites = z.object({ capabilities: dictionnaire });

export const schemaResumeEchangeLlm = z.object({
  id: entier,
  ts: horodatage,
  req_id: z.string().nullable(),
  user_id: entier.nullable(),
  chat_id: z.string().nullable(),
  model: z.string().nullable(),
  path: z.string().nullable(),
  status: z.string().nullable(),
  finish_reason: z.string().nullable(),
  prompt_tokens: entier.nullable(),
  completion_tokens: entier.nullable(),
  duration_ms: entier.nullable(),
  n_messages: entier.nullable(),
  n_tool_calls: entier.nullable(),
  error: z.string().nullable(),
});
export const schemaReponseTraficLlm = z.object({
  calls: z.array(schemaResumeEchangeLlm),
  count: entier,
  enabled: z.boolean(),
  max_entries: entier,
});
/** Détail : le résumé, sans les charges brutes, plus la requête et la réponse décodées (texte brut si illisibles). */
export const schemaDetailEchangeLlm = z.looseObject({
  id: entier,
  ts: horodatage,
  request: z.unknown(),
  response: z.unknown(),
});
export const schemaReponseEffacementTrafic = z.object({ ok: z.literal(true), deleted: entier });
