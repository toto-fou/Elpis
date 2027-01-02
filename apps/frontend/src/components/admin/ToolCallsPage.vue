<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ToolCallsPage.vue — Activity › Tool calls: each tool of a period under the axis of Metrics, unfolded on its latest failures. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ActivityFilters from "./ActivityFilters.vue";
import ActivitySearch from "./ActivitySearch.vue";
import MeasureRow from "./MeasureRow.vue";
import TimelineBoard from "./TimelineBoard.vue";
import TimelineZone from "./TimelineZone.vue";
import ToolFailures from "./ToolFailures.vue";

const adm = useAdminDomain();
const OUTCOMES = [
  { id: "", text: "admin:tool_calls.every" },
  { id: "failed", text: "admin:runs.failed" },
] as const;
const COLUMNS: readonly { readonly text: TextKey; readonly help?: TextKey }[] = [
  { text: "admin:metrics.failures" },
  { text: "admin:tool_calls.rate" },
  { text: "admin:metrics.duration", help: "admin:metrics.call_duration" },
  { text: "admin:tool_calls.total", help: "admin:tool_calls.total_help" },
];
</script>

<template>
  <div v-if="adm.adminTab === 'tool-calls' && adm.toolCalls.board">
    <ActivitySearch
      v-model:search="adm.toolCalls.search"
      v-model:outcome="adm.toolCalls.outcome"
      :hint="t('admin:tool_calls.search')"
      :outcomes="OUTCOMES"
    />
    <TimelineBoard
      v-bind="adm.toolCalls.board"
      class="mt--tools"
      @move="adm.activity.move"
      @pick="adm.activity.pick"
    >
      <template #filters><ActivityFilters :timeline="adm.toolCalls.board.timeline" /></template>
      <template #columns>
        <span
          v-for="column in COLUMNS"
          :key="column.text"
          class="mt-cell"
          :title="column.help && t(column.help)"
          >{{ t(column.text) }}</span
        >
      </template>
      <TimelineZone>
        <MeasureRow
          v-for="tool in adm.toolCalls.tools"
          :key="tool.tool"
          :class="{ 'mt-all': !tool.tool }"
          :row="tool.row"
          :foldable="tool.failed"
          :open="adm.toolCalls.folds.isOpen(tool.tool)"
          @update:open="adm.toolCalls.folds.toggle(tool.tool)"
        >
          <template #cells>
            <span
              v-for="(cell, i) in tool.cells"
              :key="i"
              class="mt-cell"
              :class="{ 'is-failure': cell.failure }"
              >{{ cell.text }}</span
            >
          </template>
          <template #under><ToolFailures :read="adm.toolCalls.folds.contents.get(tool.tool)" /></template>
        </MeasureRow>
        <p v-if="adm.toolCalls.tools.length < 2" class="mt-empty">{{ t("admin:tool_calls.none") }}</p>
      </TimelineZone>
    </TimelineBoard>
  </div>
</template>
