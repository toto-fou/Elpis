// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/routines.ts — routines planifiées du compte (`/api/routines*`) : CRUD, activation, exécution immédiate, historique des runs, webhook. */
import { z } from "zod";

import { dictionnaire, entier, horodatage } from "./commun";

export const schemaRoutine = z.object({
  id: entier,
  owner_user_id: entier,
  name: z.string(),
  cron_expr: z.string(),
  model: z.string().nullable(),
  system_prompt: z.string(),
  task_prompt: z.string(),
  /** Références des serveurs MCP (id, manifeste, url) et non les serveurs eux-mêmes. */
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
  /** Toujours faux : une routine n'a pas de sous-agents (champ gardé pour les clients existants). */
  agents_enabled: z.boolean(),
  connector_id: entier.nullable(),
  webhook_has_secret: z.boolean(),
});
export type Routine = z.infer<typeof schemaRoutine>;
/** La liste ajoute le dernier run et le nombre de runs en cours. */
export const schemaRoutineListee = schemaRoutine.extend({
  last_run: z.looseObject({}).nullable(),
  running_count: entier,
});
export const schemaReponseRoutines = z.object({ items: z.array(schemaRoutineListee) });

/** `cron` stands for `cron_expr` and `active_mcp_servers` for `mcp_servers`; `null` for an absent field; ids and kept counts may be decimal text; the server trims texts and checks the enumerations. */
export const schemaCorpsRoutine = z.object({
  name: z.string(),
  cron_expr: z.string().nullable().optional(),
  cron: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  connector_id: z.union([entier, z.string(), z.null()]).optional(),
  system_prompt: z.string().nullable().optional(),
  task_prompt: z.string().nullable().optional(),
  mcp_servers: z.array(dictionnaire).nullable().optional(),
  active_mcp_servers: z.array(dictionnaire).nullable().optional(),
  skills: z.array(z.string()).nullable().optional(),
  thinking_mode: z.boolean().nullable().optional(),
  enabled: z.boolean().nullable().optional(),
  trigger_after_id: z.union([entier, z.string(), z.null()]).optional(),
  trigger_after_on: z.string().nullable().optional(),
  runs_keep: z.union([entier, z.string(), z.null()]).optional(),
  notify_on: z.string().nullable().optional(),
  notify_keep: z.union([entier, z.string(), z.null()]).optional(),
});
export type RoutineBody = z.infer<typeof schemaCorpsRoutine>;
/** Mise à jour partielle : une clé absente reste inchangée. */
export const schemaCorpsMajRoutine = schemaCorpsRoutine.partial();
export type RoutineUpdateBody = z.infer<typeof schemaCorpsMajRoutine>;
export const schemaReponseRoutineCreee = z.object({ id: entier, ok: z.literal(true) });
export const schemaReponseActivationRoutine = z.object({ ok: z.literal(true), enabled: z.boolean() });

/** Soit le run démarré, soit `skipped` avec la raison (cap de runs simultanés ou refus du planificateur). */
export const schemaReponseLancementRoutine = z.union([
  z.object({ ok: z.literal(true), run_id: entier }),
  z.object({ ok: z.literal(false), skipped: z.literal(true), reason: z.string() }),
]);

export const schemaRunRoutine = z.object({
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
export type RunRoutine = z.infer<typeof schemaRunRoutine>;
export const schemaReponseRunsRoutine = z.object({ items: z.array(schemaRunRoutine) });
/** `stopping` vrai : arrêt demandé ; faux : le run n'était plus actif (`status` dit pourquoi). */
export const schemaReponseArretRun = z.union([
  z.object({ ok: z.literal(true), stopping: z.literal(true) }),
  z.object({ ok: z.literal(true), stopping: z.literal(false), status: z.string().nullable() }),
]);

/** Le secret n'est rendu qu'à la rotation. */
export const schemaReponseRotationWebhook = z.object({
  ok: z.literal(true),
  secret: z.string(),
  path: z.string(),
});
export const schemaReponseDesactivationWebhook = z.object({
  ok: z.literal(true),
  webhook_enabled: z.literal(false),
});
export const schemaFiltreWebhook = z.object({
  events: z.array(z.string()),
  branch: z.string(),
  repo: z.string(),
});
/** Partial filter; `null` stands for an absent field. */
export const schemaCorpsFiltreWebhook = z.object({
  events: z.array(z.string()).nullable().optional(),
  branch: z.string().nullable().optional(),
  repo: z.string().nullable().optional(),
});
export type WebhookFilterBody = z.infer<typeof schemaCorpsFiltreWebhook>;
export const schemaReponseFiltreWebhook = z.object({
  ok: z.literal(true),
  webhook_filter: schemaFiltreWebhook,
});
