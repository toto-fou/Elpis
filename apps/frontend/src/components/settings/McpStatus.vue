<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpStatus.vue — state of the last test of an MCP server: dot shape and text; colour alone carries nothing. -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { mcpTestSummary } from "../../features/settings/mcp";
import { t } from "../../platform/i18n";

const props = defineProps<{ id: string; long?: boolean; dot?: boolean; disabled?: boolean }>();
const settings = useSettingsDomain();
const state = computed(() =>
  props.disabled
    ? { kind: "none" as const, text: t("settings:mcp.state.disabled") }
    : mcpTestSummary(settings.mcpTests[props.id], props.long),
);
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 text-xs whitespace-nowrap"
    :class="[
      state.kind === 'err' ? 'text-red-600' : state.kind === 'busy' ? 'text-amber-700' : 'text-slate-500',
      dot ? 'h-7 px-2.5 rounded-full bg-slate-50 border border-slate-200' : '',
    ]"
  >
    <span
      class="elpis-mcp-pt"
      :class="{
        'elpis-mcp-pt--ok': state.kind === 'ok',
        'elpis-mcp-pt--err': state.kind === 'err',
        'elpis-mcp-pt--busy': state.kind === 'busy',
      }"
      aria-hidden="true"
    ></span>
    <span class="truncate">{{ state.text }}</span>
  </span>
</template>
