<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpList.vue — left pane of the MCP manager: search, add, servers grouped by origin (personal, shared). -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { MCP_ICONS } from "../../features/settings/mcp";
import { t } from "../../platform/i18n";
import McpRow from "./McpRow.vue";

const settings = useSettingsDomain();
const admin = computed(() => settings.user?.role === "admin");
const fresh = computed(() => (settings.mcpSel === "nouveau" ? settings.mcpForm : null));
const empty = computed(
  () => !!settings.mcpSearch.trim() && !settings.mcpPersonalList.length && !settings.mcpSharedList.length,
);

// Up / down arrows: move to the next row and select it.
function onKey(e: KeyboardEvent): void {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const target = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-mcp-ligne]") : null;
  if (!target) return;
  e.preventDefault();
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[data-mcp-ligne]")];
  const i = rows.indexOf(target) + (e.key === "ArrowDown" ? 1 : -1);
  const next = rows[Math.max(0, Math.min(rows.length - 1, i))];
  next?.focus();
  next?.click();
}
</script>

<template>
  <aside
    class="flex flex-col min-h-0 bg-slate-50 border-b md:border-b-0 md:border-r border-slate-200"
    :aria-label="t('settings:mcp.list.label')"
  >
    <div class="flex items-center gap-2 p-3">
      <label
        class="flex-1 min-w-0 flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-white border border-slate-200 text-slate-500 focus-within:border-blue-500"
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
      <button type="button" class="adm-btn adm-tool adm-btn--sm h-8" @click="settings.mcpNew()">
        <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
      </button>
    </div>

    <div class="flex-1 overflow-y-auto custom-scrollbar px-2 pb-3" @keydown="onKey">
      <p v-if="empty" class="px-2.5 py-2 text-[13px] text-slate-500">
        {{ t("settings:mcp.list.no_result", { query: settings.mcpSearch }) }}
      </p>

      <h4 class="flex items-center gap-1.5 px-2.5 pt-3 pb-1 text-xs font-semibold text-slate-500">
        {{ t("settings:mcp.list.mine") }}
        <span class="font-normal text-slate-400">{{ (settings.settings.mcp_servers || []).length }}</span>
      </h4>
      <McpRow
        v-if="fresh && fresh.scope === 'perso'"
        row-key="nouveau"
        icon="ph-plus"
        :name="fresh.name || t('settings:mcp.new_server')"
        :subtitle="t('settings:mcp.list.unsaved')"
      />
      <McpRow
        v-for="s in settings.mcpPersonalList"
        :key="s.id"
        :row-key="'p:' + s.id"
        :icon="MCP_ICONS[s.type] || 'ph-globe'"
        :name="s.name || s.id"
        :subtitle="
          s.unreadable === true
            ? admin
              ? t('settings:mcp.list.unreadable_admin')
              : t('settings:mcp.list.unreadable_user')
            : undefined
        "
        :state-id="s.id"
        :pinned="!!s.visible"
      />

      <h4 class="flex items-center gap-1.5 px-2.5 pt-4 pb-1 text-xs font-semibold text-slate-500">
        {{ t("settings:mcp.list.shared") }}
        <span class="font-normal text-slate-400">{{ settings.sharedMcpServers.length }}</span>
      </h4>
      <McpRow
        v-if="fresh && fresh.scope === 'partage'"
        row-key="nouveau"
        icon="ph-plus"
        :name="fresh.name || t('settings:mcp.new_server')"
        :subtitle="t('settings:mcp.list.unpublished')"
      />
      <McpRow
        v-for="s in settings.mcpSharedList"
        :key="s.id"
        :row-key="'s:' + s.id"
        :icon="MCP_ICONS[s.type] || 'ph-globe'"
        :name="s.name"
        :state-id="s.id"
        :disabled="!s.enabled"
        :pinned="s.enabled && settings.isSharedVisible(s.id)"
      />
      <p v-if="!settings.sharedMcpServers.length" class="px-2.5 pb-1 text-[13px] text-slate-500">
        {{ t("settings:mcp.list.none_published") }}
      </p>
    </div>
  </aside>
</template>
