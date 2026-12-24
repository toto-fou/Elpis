<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpList.vue — left pane of the MCP manager: search, new server, servers grouped by origin (personal, shared). -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { MCP_ICONS } from "../../features/settings/mcp";
import { t } from "../../platform/i18n";
import McpRow from "./McpRow.vue";

const settings = useSettingsDomain();
const admin = computed(() => settings.user?.role === "admin");
const empty = computed(
  () => !!settings.mcpSearch.trim() && !settings.mcpPersonalList.length && !settings.mcpSharedList.length,
);
const failed = (id: string) =>
  settings.mcpTests[id]?.ok === false
    ? { icon: "ph-warning-circle", text: t("settings:mcp.row.failed"), danger: true }
    : null;
const hidden = { icon: "ph-eye-slash", text: t("settings:mcp.row.hidden") };

function personalMark(s: { id: string; visible?: boolean; unreadable?: unknown }) {
  if (s.unreadable === true)
    return {
      icon: "ph-warning",
      text: t(admin.value ? "settings:mcp.list.unreadable_admin" : "settings:mcp.list.unreadable_user"),
      danger: true,
    };
  return failed(s.id) ?? (s.visible ? null : hidden);
}
function sharedMark(s: { id: string; enabled: boolean }) {
  if (!s.enabled) return { icon: "ph-prohibit", text: t("settings:mcp.state.disabled") };
  return failed(s.id) ?? (settings.isSharedVisible(s.id) ? null : hidden);
}

// Up / down arrows: move to the next row and select it.
function onKey(e: KeyboardEvent): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const target = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-mcp-row]") : null;
  if (!target) return;
  e.preventDefault();
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[data-mcp-row]")];
  const i = rows.indexOf(target) + (e.key === "ArrowDown" ? 1 : -1);
  const next = rows[Math.max(0, Math.min(rows.length - 1, i))];
  next?.focus();
  next?.click();
}
</script>

<template>
  <nav
    class="flex flex-col gap-1 min-h-0 pt-3 px-2 bg-slate-50 border-b md:border-b-0 md:border-r border-slate-200"
    :aria-label="t('settings:mcp.list.label')"
    @keydown="onKey"
  >
    <label
      class="flex items-center gap-2 h-8 mx-1 mb-1 px-2.5 shrink-0 rounded-lg bg-white border border-slate-200 text-slate-500 focus-within:border-blue-500"
    >
      <i class="ph ph-magnifying-glass text-sm" aria-hidden="true"></i>
      <input
        v-model="settings.mcpSearch"
        type="search"
        :placeholder="t('settings:mcp.list.search_placeholder')"
        :aria-label="t('settings:mcp.list.search_label')"
        class="flex-1 min-w-0 bg-transparent outline-none text-[13px] text-slate-800"
      />
    </label>
    <McpRow row-key="new" icon="ph-plus" :name="t('settings:mcp.new_server')" accent />

    <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar pb-3">
      <p v-if="empty" class="px-3 py-2 text-[13px] text-slate-500">
        {{ t("settings:mcp.list.no_result", { query: settings.mcpSearch }) }}
      </p>
      <template v-else>
        <h4 class="flex items-center gap-1.5 px-3 pt-4 pb-1 text-xs font-semibold text-slate-500">
          {{ t("settings:mcp.list.mine") }}
          <span class="font-normal text-slate-400">{{ (settings.settings.mcp_servers || []).length }}</span>
        </h4>
        <McpRow
          v-for="s in settings.mcpPersonalList"
          :key="s.id"
          :row-key="'p:' + s.id"
          :icon="MCP_ICONS[s.type] || 'ph-globe'"
          :name="s.name || s.id"
          :mark="personalMark(s)"
        />
        <p v-if="!(settings.settings.mcp_servers || []).length" class="px-3 py-1 text-[13px] text-slate-500">
          {{ t("settings:mcp.list.none_mine") }}
        </p>

        <h4 class="flex items-center gap-1.5 px-3 pt-4 pb-1 text-xs font-semibold text-slate-500">
          {{ t("settings:mcp.list.shared") }}
          <span class="font-normal text-slate-400">{{ settings.sharedMcpServers.length }}</span>
        </h4>
        <McpRow
          v-for="s in settings.mcpSharedList"
          :key="s.id"
          :row-key="'s:' + s.id"
          :icon="MCP_ICONS[s.type] || 'ph-globe'"
          :name="s.name"
          :mark="sharedMark(s)"
        />
        <p v-if="!settings.sharedMcpServers.length" class="px-3 py-1 text-[13px] text-slate-500">
          {{ t("settings:mcp.list.none_published") }}
        </p>
      </template>
    </div>
  </nav>
</template>
