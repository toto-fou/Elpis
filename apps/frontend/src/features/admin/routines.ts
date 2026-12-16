// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/routines.ts — console › Routines: who may use routines, slots, wait, public webhooks, denied tool categories (`/api/admin/routines/settings`), and every account's routines. */
import {
  adminRoutineEnabledSchema,
  adminRoutinesResponseSchema,
  ROUTINE_SLOTS_BOUNDS,
  ROUTINE_WAIT_MINUTES_BOUNDS,
  routinesSettingsResponseSchema,
  routinesSettingsSavedSchema,
  schemaReponseCategoriesMcp,
} from "@elpis/contracts";
import type { AdminRoutine, RoutinesSettings } from "@elpis/contracts";

import { reportFailure } from "./failure";
import { trackLoading } from "./load-tracking";
import type { BaseAdmin } from "./state";
import { t } from "../../platform/i18n";

/** Time for the runs of a routine turned off to stop before the list is read again. */
const STOP_SETTLE_MS = 1500;

export function createRoutinesAdmin(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { ref } = vue;
  const routinesSaving = ref(false);
  const adminRoutines = ref<AdminRoutine[]>([]);
  const adminRoutinesLoading = ref(false);
  const adminRoutinesFailed = ref(false);
  /** Local tool categories that can be denied to routines (hidden ones excluded). */
  const toolCategories = ref<{ name: string; label: string; icon: string }[]>([]);

  /** A failed load is shown on the page (with a retry), never the defaults as if they were the policy. */
  async function loadRoutinesConfig(): Promise<void> {
    await trackLoading(
      "loadRoutinesConfig",
      async () => {
        const r = await http.request(
          "/api/admin/routines/settings",
          {},
          { schema: routinesSettingsResponseSchema },
        );
        if (r.type !== "ok") return false;
        e.routinesConfig.value = r.value.config;
        links.markAdminStoreClean("routines");
        const cats = await http.request("/api/mcp/categories", {}, { schema: schemaReponseCategoriesMcp });
        if (cats.type === "ok")
          toolCategories.value = cats.value.categories
            .filter((c) => !c.hidden)
            .map((c) => ({ name: c.name, label: c.label, icon: c.icon }));
        return true;
      },
      () => void loadRoutinesConfig(),
    );
  }

  /** Whole section sent; a value out of bounds or an unknown group is refused by the core (400). */
  async function saveRoutinesConfig(): Promise<boolean> {
    if (routinesSaving.value) return false;
    routinesSaving.value = true;
    try {
      const r = await http.request(
        "/api/admin/routines/settings",
        { method: "POST" },
        { json: { routines: e.routinesConfig.value }, schema: routinesSettingsSavedSchema },
      );
      if (r.type === "ok") {
        e.routinesConfig.value = r.value.config;
        return true;
      }
      const detail =
        r.type === "rejected" || r.type === "forbidden" || r.type === "conflict" ? r.error.detail : null;
      if (detail !== null) ctx.showToast(t("admin:routines.save_refused", { detail }), "error");
      else reportFailure(ctx, r, t("admin:routines.save_failed"));
      return false;
    } finally {
      routinesSaving.value = false;
    }
  }

  async function loadAdminRoutines(): Promise<void> {
    adminRoutinesLoading.value = true;
    const r = await http.request("/api/admin/routines", {}, { schema: adminRoutinesResponseSchema });
    adminRoutinesLoading.value = false;
    adminRoutinesFailed.value = r.type !== "ok";
    if (r.type === "ok") adminRoutines.value = r.value.items;
  }

  async function setAdminRoutineEnabled(routine: AdminRoutine, enabled: boolean): Promise<void> {
    const action = enabled ? "enable" : "disable";
    const r = await http.request(
      `/api/admin/routines/${encodeURIComponent(String(routine.id))}/${action}`,
      { method: "POST" },
      { schema: adminRoutineEnabledSchema },
    );
    if (r.type !== "ok") {
      reportFailure(ctx, r, t("admin:routines.list.toggle_failed"));
      return;
    }
    routine.enabled = r.value.enabled;
    if (!enabled && routine.running_count + routine.waiting_count > 0)
      setTimeout(() => void loadAdminRoutines(), STOP_SETTLE_MS);
  }

  /** Removing the last group keeps routines to administrators (`[0]`); "All" is its own choice. */
  function toggleRoutinesGroup(id: number): void {
    const groups = e.routinesConfig.value.groups.filter((g) => g > 0);
    const next = groups.includes(id) ? groups.filter((g) => g !== id) : [...groups, id];
    e.routinesConfig.value.groups = next.length ? next : [0];
  }

  function toggleDeniedCategory(name: string): void {
    const denied = e.routinesConfig.value.denied_tool_categories;
    e.routinesConfig.value.denied_tool_categories = denied.includes(name)
      ? denied.filter((c) => c !== name)
      : [...denied, name];
  }

  return {
    routinesConfig: e.routinesConfig,
    routinesSlotsBounds: ROUTINE_SLOTS_BOUNDS,
    routinesWaitBounds: ROUTINE_WAIT_MINUTES_BOUNDS,
    routinesSaving,
    toolCategories,
    adminRoutines,
    adminRoutinesLoading,
    adminRoutinesFailed,
    loadRoutinesConfig,
    saveRoutinesConfig,
    loadAdminRoutines,
    setAdminRoutineEnabled,
    toggleRoutinesGroup,
    toggleDeniedCategory,
  };
}

/** Defaults shown before the section is read: the core's own defaults. */
export function defaultRoutinesSettings(): RoutinesSettings {
  return {
    groups: [],
    slots_per_account: 5,
    wait_max_minutes: 15,
    public_webhooks: true,
    denied_tool_categories: [],
  };
}
