<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpRow.vue — row of the left MCP pane: icon, name, and a mark only when something needs a look. -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";

const props = defineProps<{
  rowKey: string;
  icon: string;
  name: string;
  /** Mark on the right (failed test, out of the panel, inactive, unreadable), with its text for the tooltip. */
  mark?: { icon: string; text: string; danger?: boolean } | null;
  accent?: boolean;
}>();
const settings = useSettingsDomain();
const active = computed(() => settings.mcpSel === props.rowKey);
</script>

<template>
  <button
    type="button"
    data-mcp-row
    :aria-current="active ? 'true' : undefined"
    class="w-full flex items-center gap-2.5 h-9 px-3 rounded-lg text-left text-[13.5px] transition-colors"
    :class="[
      active ? 'bg-white text-slate-900 font-semibold shadow-sm ring-1 ring-slate-200' : 'hover:bg-slate-100',
      accent ? 'text-blue-600 font-medium' : active ? '' : 'text-slate-700',
    ]"
    @click="settings.mcpSelect(rowKey)"
  >
    <i
      class="ph text-base shrink-0"
      :class="[icon, accent || active ? 'text-blue-600' : 'text-slate-400']"
      aria-hidden="true"
    ></i>
    <span class="flex-1 min-w-0 truncate">{{ name }}</span>
    <template v-if="mark">
      <i
        class="ph text-[15px] shrink-0"
        :class="[mark.icon, mark.danger ? 'text-red-600' : 'text-slate-400']"
        :title="mark.text"
        aria-hidden="true"
      ></i>
      <span class="sr-only">{{ mark.text }}</span>
    </template>
  </button>
</template>
