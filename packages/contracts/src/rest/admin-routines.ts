// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-routines.ts — console Routines: who may use routines, slots, wait, public webhooks, denied tool categories (`routines` section of config.json), and every account's routines. */
import { z } from "zod";

import { entier, horodatage } from "./commun";

/** Bounds the core applies to the settings. */
export const ROUTINE_SLOTS_BOUNDS = [1, 50] as const;
export const ROUTINE_WAIT_MINUTES_BOUNDS = [0, 120] as const;

export const routinesSettingsSchema = z.strictObject({
  /** Groups allowed to create and run routines; empty: every account. Administrators always may. */
  groups: z.array(entier).max(200),
  slots_per_account: entier.min(ROUTINE_SLOTS_BOUNDS[0]).max(ROUTINE_SLOTS_BOUNDS[1]),
  wait_max_minutes: entier.min(ROUTINE_WAIT_MINUTES_BOUNDS[0]).max(ROUTINE_WAIT_MINUTES_BOUNDS[1]),
  public_webhooks: z.boolean(),
  /** Local tool categories a routine may not use, since it runs unattended. */
  denied_tool_categories: z.array(z.string().min(1).max(80)).max(100),
});
export type RoutinesSettings = z.infer<typeof routinesSettingsSchema>;

export const routinesSettingsResponseSchema = z.object({ config: routinesSettingsSchema });
export const routinesSettingsBodySchema = z.object({ routines: routinesSettingsSchema });
export const routinesSettingsSavedSchema = z.object({ ok: z.literal(true), config: routinesSettingsSchema });

/** One routine as the console lists it: owner, schedule, state, last run. */
export const adminRoutineSchema = z.object({
  id: entier,
  name: z.string(),
  owner_user_id: entier,
  owner: z.string(),
  cron_expr: z.string(),
  enabled: z.boolean(),
  webhook_enabled: z.boolean(),
  trigger_after_id: entier.nullable(),
  running_count: entier,
  waiting_count: entier,
  last_status: z.string().nullable(),
  last_started_at: horodatage.nullable(),
});
export type AdminRoutine = z.infer<typeof adminRoutineSchema>;

export const adminRoutinesResponseSchema = z.object({ items: z.array(adminRoutineSchema) });
export const adminRoutineEnabledSchema = z.object({ ok: z.literal(true), enabled: z.boolean() });
