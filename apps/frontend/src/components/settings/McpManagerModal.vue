<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpManagerModal.vue — MCP server manager with two panes: grouped list on the left, editable detail on the right. -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import McpDetail from "./McpDetail.vue";
import McpList from "./McpList.vue";

const settings = useSettingsDomain();
const total = computed(() => (settings.settings.mcp_servers || []).length + settings.sharedMcpServers.length);
</script>

<template>
  <Transition name="modal">
    <div
      v-if="settings.showMcpManagerModal"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      aria-labelledby="mcp-titre"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="settings.closeMcpManager"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-[880px] h-[min(620px,calc(100vh-2rem))] overflow-hidden flex flex-col"
      >
        <header class="flex items-center gap-3 px-5 py-3.5 border-b border-slate-200 shrink-0">
          <span class="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
            <i class="ph ph-plug text-lg" aria-hidden="true"></i>
          </span>
          <div class="flex-1 min-w-0">
            <h3 id="mcp-titre" class="elpis-mcp-titre text-lg font-semibold text-slate-800 leading-tight">
              {{ t("settings:mcp.manager.title") }}
            </h3>
            <p class="text-xs text-slate-500">
              {{ t("settings:mcp.manager.summary", { count: total, pinned: settings.pinnedServers.length }) }}
            </p>
          </div>
          <button
            type="button"
            :aria-label="t('common:actions.close')"
            :title="t('common:actions.close')"
            class="w-8 h-8 rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center transition-colors"
            @click="settings.closeMcpManager"
          >
            <i class="ph ph-x" aria-hidden="true"></i>
          </button>
        </header>
        <div
          class="flex-1 min-h-0 grid grid-cols-1 grid-rows-[minmax(0,36%)_minmax(0,1fr)] md:grid-cols-[248px_minmax(0,1fr)] md:grid-rows-1"
        >
          <McpList />
          <McpDetail />
        </div>
      </div>
    </div>
  </Transition>
</template>
