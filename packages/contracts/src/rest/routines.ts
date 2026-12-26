// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routines.ts — the account's scheduled routines (`/api/routines*`): CRUD, on/off, run now, run log, webhook. */
import { z } from "zod";

import { dictionnaire, entier, horodatage } from "./commun";

export const routineSchema = z.object({
  id: entier,
  owner_user_id: entier,
  name: z.string(),
  cron_expr: z.string(),
  model: z.string().nullable(),
  system_prompt: z.string(),
  task_prompt: z.string(),
  /** References to the MCP servers (id, manifest, url), not the servers themselves. */
  mcp_snapshot: z.array(dictionnaire),
  skills: z.array(z.string()),
  thinking_mode: z.boolean(),
  enabled: z.boolean(),
  created_at: horodatage,
  updated_at: horodatage,
  last_fire_minute: z.unknown(),
  runs_keep: entier,
  notify_on: z.enum(["all", "error", "none"]),
  notify_keep: entier,
  webhook_enabled: z.boolean(),
  webhook_filter: dictionnaire,
  trigger_after_id: entier.nullable(),
  trigger_after_on: z.enum(["ok", "error", "always"]),
  /** Always false: a routine has no sub-agents (field kept for existing clients). */
  agents_enabled: z.boolean(),
  connector_id: entier.nullable(),
  webhook_has_secret: z.boolean(),
});
export type Routine = z.infer<typeof routineSchema>;
/** The list adds the last run and the number of runs running and waiting. */
export const listedRoutineSchema = routineSchema.extend({
  last_run: z.looseObject({}).nullable(),
  running_count: entier,
  waiting_count: entier,
});
/** `slots`: the account's concurrent runs; `wait_max_minutes`: minutes a due run waits for a free slot (0: skipped at once); `allowed`: the account may create and run routines; `public_webhooks`: webhooks are open on this server; `builtin_engine`: name of the built-in server's engine (llama.cpp, vLLM, SGLang…). */
export const routinesResponseSchema = z.object({
  items: z.array(listedRoutineSchema),
  slots: entier,
  wait_max_minutes: entier,
  allowed: z.boolean(),
  public_webhooks: z.boolean(),
  builtin_engine: z.string(),
});

/** `cron` stands for `cron_expr` and `active_mcp_servers` for `mcp_servers`; `null` for an absent field; ids and kept counts may be decimal text; the server trims texts and checks the enumerations. */
export const routineBodySchema = z.object({
  name: z.string(),
  cron_expr: z.string().nullable().optional(),
  cron: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  connector_id: z.union([entier, z.string(), z.null()]).optional(),
  system_prompt: z.string().nullable().optional(),
  task_prompt: z.string().nullable().optional(),
  mcp_servers: z.array(dictionnaire).nullable().optional(),
  active_mcp_servers: z.array(dictionnaire).nullable().optional(),
  skills: z.array(z.string()).max(1000).nullable().optional(),
  thinking_mode: z.boolean().nullable().optional(),
  enabled: z.boolean().nullable().optional(),
  trigger_after_id: z.union([entier, z.string(), z.null()]).optional(),
  trigger_after_on: z.string().nullable().optional(),
  runs_keep: z.union([entier, z.string(), z.null()]).optional(),
  notify_on: z.string().nullable().optional(),
  notify_keep: z.union([entier, z.string(), z.null()]).optional(),
});
export type RoutineBody = z.infer<typeof routineBodySchema>;
/** Partial update: a missing key stays unchanged. */
export const routineUpdateBodySchema = routineBodySchema.partial();
export type RoutineUpdateBody = z.infer<typeof routineUpdateBodySchema>;
export const routineCreatedSchema = z.object({ id: entier, ok: z.literal(true) });
export const routineEnabledSchema = z.object({ ok: z.literal(true), enabled: z.boolean() });

/** The run started (or waiting for a slot), or `skipped` with its reason (no free slot, or the scheduler refused). */
export const routineLaunchSchema = z.union([
  z.object({ ok: z.literal(true), run_id: entier }),
  z.object({ ok: z.literal(false), skipped: z.literal(true), reason: z.string() }),
]);

export const routineRunSchema = z.object({
  id: entier,
  routine_id: entier,
  owner_user_id: entier,
  status: z.string(),
  trigger: z.string(),
  started_at: horodatage,
  ended_at: horodatage.nullable(),
  duration_ms: entier.nullable(),
  input_tokens: entier.nullable(),
  output_tokens: entier.nullable(),
  summary: z.string().nullable(),
  error: z.string().nullable(),
  tool_limit_reached: entier,
  worker_boot_id: z.string().nullable(),
  heartbeat_at: horodatage.nullable(),
  files: z.array(z.unknown()),
});
export type RoutineRun = z.infer<typeof routineRunSchema>;
/** Why the server did not start a routine, or ended its run: first line of `error`, sometimes followed by a technical detail. */
export const ROUTINE_RUN_REASONS = [
  "account_not_found",
  "account_recheck",
  "account_suspended",
  "already_active",
  "chain_depth",
  "deleted",
  "disabled",
  "engine_not_allowed",
  "engine_unavailable",
  "engine_unreachable",
  "interrupted",
  "no_slot",
  "not_allowed",
  "process_stopped",
  "settings_unreadable",
  "slot_timeout",
  "stopped_by_server",
] as const;
export type RoutineRunReason = (typeof ROUTINE_RUN_REASONS)[number];
export const routineRunsResponseSchema = z.object({ items: z.array(routineRunSchema) });
/** `stopping` true: stop requested; false: the run was no longer active (`status` says why). */
export const runStopSchema = z.union([
  z.object({ ok: z.literal(true), stopping: z.literal(true) }),
  z.object({ ok: z.literal(true), stopping: z.literal(false), status: z.string().nullable() }),
]);

/** The secret is returned on rotation only. */
export const webhookRotationSchema = z.object({
  ok: z.literal(true),
  secret: z.string(),
  path: z.string(),
});
export const webhookDisabledSchema = z.object({
  ok: z.literal(true),
  webhook_enabled: z.literal(false),
});
export const webhookFilterSchema = z.object({
  events: z.array(z.string()),
  branch: z.string(),
  repo: z.string(),
});
/** Partial filter; `null` stands for an absent field. */
export const webhookFilterBodySchema = z.object({
  events: z.array(z.string()).max(1000).nullable().optional(),
  branch: z.string().nullable().optional(),
  repo: z.string().nullable().optional(),
});
export type WebhookFilterBody = z.infer<typeof webhookFilterBodySchema>;
export const webhookFilterResponseSchema = z.object({
  ok: z.literal(true),
  webhook_filter: webhookFilterSchema,
});
