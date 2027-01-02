// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/runs.ts — runs (`/api/runs/*`) and control of a turn (`/api/chat/*`, `/api/chats/active-runs`). */
import { z } from "zod";

import { entier, horodatage } from "./commun";
import { approvalAnswerSchema } from "./reglages";

const champsExecution = {
  id: z.string(),
  kind: z.string(),
  user_id: entier.nullable(),
  chat_id: z.string(),
  routine_id: entier.nullable(),
  parent_id: z.string(),
  project_id: entier.nullable(),
  model: z.string(),
  engine: z.string(),
  started_at: horodatage,
  ended_at: horodatage.nullable(),
  status: z.string(),
  error_kind: z.string(),
  input_tokens: entier,
  output_tokens: entier,
  cache_read_tokens: entier,
  cache_creation_tokens: entier,
  thinking_tokens: entier,
  llm_calls: entier,
  prefill_ms: entier,
  decode_ms: entier,
  tool_calls: entier,
  tool_errors: entier,
  tool_families: z.record(z.string(), z.number()),
  files_changed: entier,
  sandbox_cpu_peak: z.number().nullable(),
  sandbox_mem_peak_mb: z.number().nullable(),
  tool_tokens: entier,
};

export const schemaLigneExecution = z.object(champsExecution);
/** Row of the `runs` table; `children` (child runs, recursive) in the children of a timeline. */
export type Execution = z.infer<typeof schemaLigneExecution> & { children?: Execution[] | undefined };
export const schemaExecution: z.ZodType<Execution> = schemaLigneExecution.extend({
  children: z.lazy(() => z.array(schemaExecution)).optional(),
});

export const schemaEtapeLlm = z.object({
  type: z.literal("llm"),
  at: horodatage,
  ts: horodatage,
  source: z.string(),
  model: z.string(),
  connector: z.string(),
  input_tokens: entier,
  output_tokens: entier,
  cache_read_tokens: entier,
  cache_creation_tokens: entier,
  thinking_tokens: entier,
  tool_tokens: entier,
  duration_ms: entier,
  iterations: entier,
  status: z.string(),
  error_kind: z.string(),
});
export const schemaEtapeOutil = z.object({
  type: z.literal("tool"),
  at: horodatage,
  call_id: z.string().nullable(),
  started_at: horodatage.nullable(),
  ts: horodatage,
  tool_name: z.string(),
  category: z.string().nullable(),
  status: z.string(),
  duration_ms: entier,
  exit_code: entier.nullable(),
  args_bytes: entier.nullable(),
  result_bytes: entier.nullable(),
  error_short: z.string().nullable(),
  argument: z.string(),
  result: z.string(),
});
export const schemaEtapeFille = z.object({
  type: z.literal("child"),
  at: horodatage,
  run_id: z.string(),
  kind: z.string().nullable(),
  status: z.string().nullable(),
  duration_ms: entier,
});
export const schemaEtapeChronologie = z.discriminatedUnion("type", [
  schemaEtapeLlm,
  schemaEtapeOutil,
  schemaEtapeFille,
]);
export const schemaChronologie = z.object({
  run: schemaExecution,
  events: z.array(schemaEtapeChronologie),
  children: z.array(schemaExecution),
});

/** File downloaded from `/api/runs/:id/export`: complete timelines, secrets masked. */
export const schemaExportExecution = schemaChronologie.extend({
  format: z.literal("elpis-run/1"),
  children_timelines: z.array(schemaChronologie),
});
/** Resumption fields, present only when a run holds the chat (`resumable: true`); `last_run_id`: at rest, the last turn of the chat, as its messages carry it. */
export const schemaEtatGeneration = z.object({
  generation_running: z.boolean(),
  run_id: z.string().nullable(),
  resumable: z.boolean(),
  last_run_id: z.string().optional(),
  started_at: horodatage.nullable().optional(),
  /** Server clock when answering, to read `started_at` and the replayed `_t` without the client's clock offset. */
  server_now: horodatage.optional(),
  base_count: entier.nullable().optional(),
  is_continue: z.boolean().optional(),
  user_message: z.string().optional(),
  engine_key: z.string().optional(),
});
export const schemaReponseRunsActifs = z.object({ chat_ids: z.array(z.string()) });

/** `run_id`: the turn to stop, named by its page: it may still be on its way. */
export const schemaCorpsAnnulation = z.object({
  chat_id: z.string().optional(),
  run_id: z.string().optional(),
});
export const schemaReponseAnnulation = z.object({ status: z.literal("cancelled") });
export const schemaCorpsAnnulationTache = z.object({ child_id: z.string() });
/** Answer to a call waiting for the user; `comment`: with a refusal, what to do instead. */
export const approvalBodySchema = z.object({
  chat_id: z.string(),
  call_id: z.string(),
  answer: approvalAnswerSchema,
  comment: z.string().trim().optional(),
});
export const schemaReponseAnnulationTache = z.object({ status: z.literal("cancelled"), active: z.boolean() });

/** An absent or empty `chat_id` answers `no_chat`. */
export const schemaCorpsFinRaisonnement = z.object({ chat_id: z.string().optional() });
/** `reason` vide si `ok` ; sinon `no_chat`, `disabled`, `no_active_completion`, `unsupported` ou `engine_refused`. */
export const schemaReponseFinRaisonnement = z.object({ ok: z.boolean(), reason: z.string() });
