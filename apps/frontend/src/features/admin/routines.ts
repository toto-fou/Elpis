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
import type { BaseAdmin } from "./state";
import { t } from "../../platform/i18n";

export function createRoutinesAdmin(b: BaseAdmin) {
  const { vue, ctx, e, links, http } = b;
  const { ref } = vue;
  const routinesSaving = ref(false);
  const adminRoutines = ref<AdminRoutine[]>([]);
  const adminRoutinesLoading = ref(false);
  const adminRoutinesFailed = ref(false);
  /** Local tool categories that can be denied to routines (hidden ones excluded). */
  const toolCategories = ref<{ name: string; label: string; icon: string }[]>([]);

  async function loadRoutinesConfig(): Promise<void> {
    const r = await http.request(
      "/api/admin/routines/settings",
      {},
      { schema: routinesSettingsResponseSchema },
    );
    if (r.type !== "ok") return;
    e.routinesConfig.value = r.value.config;
    links.markAdminStoreClean("routines");
    const cats = await http.request("/api/mcp/categories", {}, { schema: schemaReponseCategoriesMcp });
    if (cats.type === "ok")
      toolCategories.value = cats.value.categories
        .filter((c) => !c.hidden)
        .map((c) => ({ name: c.name, label: c.label, icon: c.icon }));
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
    if (r.type === "ok") routine.enabled = r.value.enabled;
    else reportFailure(ctx, r, t("admin:routines.list.toggle_failed"));
  }

  function toggleRoutinesGroup(id: number): void {
    const groups = e.routinesConfig.value.groups;
    e.routinesConfig.value.groups = groups.includes(id) ? groups.filter((g) => g !== id) : [...groups, id];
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
