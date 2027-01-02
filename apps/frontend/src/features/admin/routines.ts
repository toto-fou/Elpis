// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/routines.ts — console › Routines: who may use routines, slots, wait, public webhooks, denied tool categories (`/api/admin/routines/settings`), and every account's routines. */
import {
  adminRoutineEnabledSchema,
  adminRoutinesResponseSchema,
  routinesSettingsResponseSchema,
  routinesSettingsSavedSchema,
} from "@elpis/contracts";
import type { AdminRoutine, RoutinesSettings } from "@elpis/contracts";

import { saveBlock, send } from "./failure";
import { pageReader } from "./load-tracking";
import { takeBlock } from "./state";
import type { BaseAdmin, Saved } from "./state";

/** Time for the runs of a routine turned off to stop before the list is read again. */
const STOP_SETTLE_MS = 1500;

export function createRoutinesAdmin(b: BaseAdmin) {
  const { vue, e, http } = b;
  const { ref } = vue;
  /** `null` until they are read. */
  const adminRoutines = ref<AdminRoutine[] | null>(null);
  /** Tool categories that can be denied to routines. */
  const toolCategories = ref<{ name: string; label: string }[]>([]);

  const loadRoutinesConfig = pageReader(
    http,
    "loadRoutinesConfig",
    "/api/admin/routines/settings",
    routinesSettingsResponseSchema,
    (reply) => {
      takeBlock(e, "routines", e.routinesConfig, reply.config);
      toolCategories.value = reply.categories;
    },
  );

  const saveRoutinesConfig = (): Promise<Saved> =>
    saveBlock(
      b,
      "routines",
      {
        url: "/api/admin/routines/settings",
        json: { routines: e.routinesConfig.value },
        schema: routinesSettingsSavedSchema,
      },
      (reply, untouched) => {
        if (untouched) e.routinesConfig.value = reply.config;
      },
    );

  const loadAdminRoutines = pageReader(
    http,
    "loadAdminRoutines",
    "/api/admin/routines",
    adminRoutinesResponseSchema,
    (reply) => (adminRoutines.value = reply.items),
  );

  async function setAdminRoutineEnabled(routine: AdminRoutine, enabled: boolean): Promise<void> {
    const action = enabled ? "enable" : "disable";
    const url = `/api/admin/routines/${encodeURIComponent(String(routine.id))}/${action}`;
    const r = await send(b, "POST", url, "admin:routines.toggle_failed", {
      schema: adminRoutineEnabledSchema,
    });
    if (!r) return;
    routine.enabled = r.value.enabled;
    if (!enabled && routine.running_count + routine.waiting_count > 0)
      setTimeout(() => void loadAdminRoutines(), STOP_SETTLE_MS);
  }

  return {
    routinesConfig: e.routinesConfig,
    toolCategories,
    adminRoutines,
    loadRoutinesConfig,
    saveRoutinesConfig,
    loadAdminRoutines,
    setAdminRoutineEnabled,
  };
}

/** Defaults shown before the section is read: the core's own defaults. */
export function defaultRoutinesSettings(): RoutinesSettings {
  return {
    slots_per_account: 5,
    wait_max_minutes: 15,
    public_webhooks: true,
    denied_tool_categories: [],
  };
}
