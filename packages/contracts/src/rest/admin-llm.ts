// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-llm.ts — console: shared LLM connectors, built-in engine report, debuggable traffic. */
import { z } from "zod";

import { entier, horodatage } from "./commun";
import {
  schemaConnecteurLlm,
  schemaPresetFournisseur,
  schemaRapportMoteur,
  schemaReponseTestConnecteurLlm,
} from "./llm";

export const schemaReponseConnecteursPartages = z.object({
  connectors: z.array(schemaConnecteurLlm),
  presets: z.record(z.string(), schemaPresetFournisseur),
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

/** An engine as it is being typed; `engine`: its key once saved (`builtin`, `conn:<id>`), whose stored API key serves when `api_key` is absent. */
export const schemaCorpsSondeMoteur = z.object({
  engine: z.string().optional(),
  address: z.string(),
  api_key: z.string().optional(),
  model: z.string().optional(),
  type: z.string().optional(),
  /** Also asks for one token of answer. */
  full: z.boolean().optional(),
});
/** What was found: `address` as typed, or completed when only the completed one answers; `recognized` when the engine said its type itself; `report` unless it speaks another dialect than OpenAI's. */
export const schemaReponseSondeMoteur = schemaReponseTestConnecteurLlm.extend({
  address: z.string(),
  type: z.string(),
  label: z.string(),
  recognized: z.boolean(),
  models: z.array(z.string()),
  report: schemaRapportMoteur.nullable(),
});
export type ReponseSondeMoteur = z.infer<typeof schemaReponseSondeMoteur>;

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
/** Detail: the summary, without the raw payloads, plus the decoded request and response (raw text if unreadable). */
export const schemaDetailEchangeLlm = z.looseObject({
  id: entier,
  ts: horodatage,
  request: z.unknown(),
  response: z.unknown(),
});
export const schemaReponseEffacementTrafic = z.object({ ok: z.literal(true), deleted: entier });
