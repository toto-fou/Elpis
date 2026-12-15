<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpRow.vue — row of the left MCP pane: icon, name, state or detail, pin to panel. -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import McpStatus from "./McpStatus.vue";

const props = defineProps<{
  rowKey: string;
  icon: string;
  name: string;
  stateId?: string;
  subtitle?: string;
  pinned?: boolean;
  disabled?: boolean;
}>();
const settings = useSettingsDomain();
const active = computed(() => settings.mcpSel === props.rowKey);
</script>

<template>
  <button
    type="button"
    data-mcp-ligne
    :aria-current="active ? 'true' : undefined"
    class="w-full flex items-center gap-2.5 min-h-[48px] px-2.5 py-1.5 rounded-lg text-left transition-colors"
    :class="active ? 'bg-blue-50' : 'hover:bg-slate-100'"
    @click="settings.mcpSelect(rowKey)"
  >
    <span
      class="w-8 h-8 rounded-lg bg-white border border-slate-200 text-slate-600 flex items-center justify-center shrink-0"
    >
      <i class="ph text-base" :class="icon" aria-hidden="true"></i>
    </span>
    <span class="flex-1 min-w-0 flex flex-col">
      <span class="text-sm font-semibold text-slate-800 truncate">{{ name }}</span>
      <McpStatus v-if="stateId" :id="stateId" :disabled="disabled" />
      <span v-else class="text-xs text-slate-500 truncate">{{ subtitle }}</span>
    </span>
    <template v-if="pinned">
      <i
        class="ph ph-push-pin text-sm text-blue-600 shrink-0"
        :title="t('settings:mcp.row.pinned_title')"
        aria-hidden="true"
      ></i>
      <span class="sr-only">{{ t("settings:mcp.row.pinned_sr") }}</span>
    </template>
  </button>
</template>
