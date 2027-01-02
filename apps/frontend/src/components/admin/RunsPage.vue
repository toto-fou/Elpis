<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RunsPage.vue — Activity › Runs: the runs of a period under the axis of Metrics, each one unfolded on where its time went. -->
<script setup lang="ts">
import type { ListedRun } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { glued, percent, seconds, tokens } from "../../features/admin/figures";
import { originName } from "../../features/admin/measure-rows";
import type { Outcome, RunSort } from "../../features/admin/runs";
import { SIGNS } from "../../features/admin/status";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ActivityFilters from "./ActivityFilters.vue";
import ActivitySearch from "./ActivitySearch.vue";
import MeasureRow from "./MeasureRow.vue";
import RunSteps from "./RunSteps.vue";
import TimelineBoard from "./TimelineBoard.vue";
import TimelineZone from "./TimelineZone.vue";

const adm = useAdminDomain();
const OUTCOMES: readonly { readonly id: Outcome; readonly text: TextKey }[] = [
  { id: "", text: "admin:runs.all" },
  { id: "failed", text: "admin:runs.failed" },
  { id: "stopped", text: "admin:runs.interrupted" },
];
const COLUMNS: readonly {
  readonly id: RunSort;
  readonly text: TextKey;
  readonly help?: TextKey;
  readonly figure?: true;
}[] = [
  { id: "started_at", text: "admin:runs.col.started" },
  { id: "username", text: "admin:runs.col.account" },
  { id: "kind", text: "admin:metrics.origin" },
  { id: "model", text: "admin:metrics.model" },
  { id: "duration", text: "admin:runs.col.duration", help: "admin:runs.col.duration_help", figure: true },
  { id: "input_tokens", text: "admin:runs.col.input", help: "admin:runs.col.input_help", figure: true },
  { id: "output_tokens", text: "admin:runs.col.output", help: "admin:runs.col.output_help", figure: true },
  { id: "tool_calls", text: "admin:runs.col.tools", figure: true },
  { id: "status", text: "admin:runs.col.state" },
];

const count = computed(() => {
  const { total, all } = adm.runs;
  return total === all
    ? t("admin:runs.count", { count: total, n: formatNumber(total) })
    : t("admin:runs.count_of", { n: formatNumber(total), all: formatNumber(all) });
});
const rows = computed(() => adm.runs.items.map((run) => ({ run, end: adm.runs.endOf(run) })));
const lasted = (run: ListedRun): string =>
  glued(seconds((run.ended_at ?? Date.now() / 1000) - run.started_at));
const cached = (run: ListedRun): string =>
  t("admin:runs.cache_share", {
    share: glued(percent(run.input_tokens ? (100 * run.cache_read_tokens) / run.input_tokens : 0)),
  });
</script>

<template>
  <div v-if="adm.adminTab === 'runs' && adm.runs.board">
    <TimelineBoard
      v-bind="adm.runs.board"
      class="mt--single"
      @move="adm.activity.move"
      @pick="adm.activity.pick"
    >
      <template #filters><ActivityFilters :timeline="adm.runs.board.timeline" /></template>
      <TimelineZone><MeasureRow v-for="row in adm.runs.rows" :key="row.id" :row="row" /></TimelineZone>
    </TimelineBoard>

    <ActivitySearch
      v-model:search="adm.runs.search"
      v-model:outcome="adm.runs.outcome"
      :hint="t('admin:runs.search')"
      :outcomes="OUTCOMES"
    >
      <span class="mt-count" role="status">{{ count }}</span>
    </ActivitySearch>

    <div class="mt-list" :class="{ 'is-stale': adm.runs.behind }">
      <div class="mt-list__head">
        <button
          v-for="column in COLUMNS"
          :key="column.id"
          type="button"
          :class="{ 'is-figure': column.figure }"
          :title="column.help && t(column.help)"
          :aria-pressed="adm.runs.sort.by === column.id"
          @click="adm.runs.sortBy(column.id)"
        >
          {{ t(column.text) }}
          <i
            v-if="adm.runs.sort.by === column.id"
            class="ph"
            :class="adm.runs.sort.down ? 'ph-caret-down' : 'ph-caret-up'"
            aria-hidden="true"
          ></i>
        </button>
      </div>
      <div
        v-for="{ run, end } in rows"
        :key="run.id"
        class="mt-group"
        :class="{ 'is-open': adm.runs.folds.isOpen(run.id) }"
      >
        <component
          :is="adm.adminIsAdmin ? 'button' : 'div'"
          class="mt-list__row"
          v-bind="adm.adminIsAdmin ? { type: 'button', 'aria-expanded': adm.runs.folds.isOpen(run.id) } : {}"
          @click="adm.adminIsAdmin && adm.runs.folds.toggle(run.id)"
        >
          <span class="mt-list__when">
            <i v-if="adm.adminIsAdmin" class="ph ph-caret-right mt-caret" aria-hidden="true"></i>
            {{ adm.runs.moment(run.started_at) }}
          </span>
          <b>{{ run.username || "–" }}</b>
          <span>{{ originName(run.kind) }}</span>
          <span>{{ run.model || "–" }}</span>
          <span class="is-figure">{{ lasted(run) }}</span>
          <span class="is-figure" :title="cached(run)">{{ glued(tokens(run.input_tokens)) }}</span>
          <span class="is-figure">{{ glued(tokens(run.output_tokens)) }}</span>
          <span class="is-figure">{{ run.tool_calls ? formatNumber(run.tool_calls) : "–" }}</span>
          <span class="adm-status" :data-state="end.state" :title="end.text">
            <i
              class="ph"
              :class="end.state === 'running' ? 'ph-spinner-gap animate-spin' : SIGNS[end.state]"
              aria-hidden="true"
            ></i>
            <span :class="{ 'sr-only': end.state === 'ok' }">{{ end.text }}</span>
          </span>
        </component>
        <div v-if="adm.adminIsAdmin" class="mt-fold">
          <div class="mt-under">
            <RunSteps
              v-if="adm.runs.folds.contents.has(run.id)"
              :read="adm.runs.folds.contents.get(run.id)"
              :failure="end.state === 'down' ? end.text : ''"
            />
          </div>
        </div>
      </div>
      <p v-if="!rows.length" class="mt-empty">{{ t("admin:runs.none") }}</p>
    </div>
    <button v-if="adm.runs.left > 0" type="button" class="adm-link mt-more" @click="adm.runs.more()">
      {{ t("admin:runs.more", { count: adm.runs.left, n: formatNumber(adm.runs.left) }) }}
    </button>
  </div>
</template>
