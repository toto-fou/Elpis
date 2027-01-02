<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MetricsPage.vue — Activity › Metrics: six views of the same period and filters, as charts; a point of a chart opens the day, the list or the run it stands for, or keeps the page to a name. -->
<script setup lang="ts">
import { computed, provide, reactive, ref, shallowRef } from "vue";

import { POINTED, without } from "../../features/admin/charts";
import type { Chart } from "../../features/admin/charts";
import { useAdminDomain } from "../../features/admin/domain";
import { liveTables } from "../../features/admin/live-tables";
import { VIEWS } from "../../features/admin/metrics-views";
import type { ViewId } from "../../features/admin/metrics-views";
import { t } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";
import ModalWindow from "../common/ModalWindow.vue";
import ChartBlock from "./ChartBlock.vue";
import ChartTip from "./ChartTip.vue";
import MetricsBar from "./MetricsBar.vue";
import MetricsChoice from "./MetricsChoice.vue";
import MetricsFigures from "./MetricsFigures.vue";
import SplitTable from "./SplitTable.vue";

const adm = useAdminDomain();
const tip = shallowRef(null);
provide(POINTED, { slot: ref(null), tip });

const live = computed(() => adm.activity.view === "live");
function open(view: ViewId): void {
  if (live.value) adm.activity.show("week");
  adm.metrics.view = view;
}

/** Series hidden, by chart. */
const hidden = reactive(new Map<string, Set<string>>());
const NONE: ReadonlySet<string> = new Set();
function toggle({ id }: Chart, key: string): void {
  const own = new Set(hidden.get(id));
  if (!own.delete(key)) own.add(key);
  hidden.set(id, own);
}

const largeId = ref<string | null>(null);
const large = computed(() => adm.metrics.charts.find(({ id }) => id === largeId.value));
const close = (): void => void (largeId.value = null);
useLayer(() => large.value !== undefined, close);

/** Follows a point of a chart. */
function pick(chart: Chart, at: number, of: number): void {
  // Drawn for another period: its places are not those of the one asked.
  if (adm.metrics.stale) return;
  const step = adm.metrics.axis?.step;
  if (chart.kind === "rank") {
    const row = chart.rows[at];
    // What belongs to no account cannot be asked for.
    if (!chart.by || !row || (chart.by === "user" && !row.key)) return;
    adm.activity.keep(chart.by, { value: row.key, name: row.name });
  } else if (chart.kind === "cloud") {
    const run = without(chart, hidden.get(chart.id) ?? NONE).lines[of]?.runs[at];
    if (run) void adm.openRun(run.id);
  } else if (chart.kind !== "time" || step === "live") return;
  else if (step === "hour") {
    adm.activity.keepHour(at);
    void adm.goAdminPage(chart.list ?? "runs");
  } else adm.activity.zoom(at);
  tip.value = null;
  close();
}
function zoom(from: number, to: number): void {
  if (adm.metrics.stale) return;
  adm.activity.zoom(from, to);
  close();
}
const pickedOf = (chart: Chart): string | undefined =>
  chart.kind === "rank" && chart.by ? adm.activity.filters[chart.by]?.value : undefined;
const tables = computed(() => {
  const now = adm.metrics.live;
  return now ? liveTables(now, adm.overview?.services ?? []) : [];
});
</script>

<template>
  <div v-if="adm.adminTab === 'metrics'" class="ch-page">
    <nav class="ch-views" :aria-label="t('admin:metrics.views')">
      <button
        v-for="(view, id) in VIEWS"
        :key="id"
        type="button"
        :aria-current="!live && adm.metrics.view === id ? 'page' : undefined"
        @click="open(id)"
      >
        {{ t(view.text) }}
      </button>
    </nav>
    <MetricsBar />
    <div v-if="adm.metrics.axis" class="ch-body" :class="{ 'is-stale': adm.metrics.stale }">
      <MetricsFigures />
      <MetricsChoice />
      <div class="ch-grid">
        <ChartBlock
          v-for="chart in adm.metrics.charts"
          :key="chart.id"
          :chart="chart"
          :axis="adm.metrics.axis"
          :hidden="hidden.get(chart.id) ?? NONE"
          :picked="pickedOf(chart)"
          @toggle="toggle(chart, $event)"
          @pick="(at, of) => pick(chart, at, of)"
          @zoom="zoom"
        >
          <template #actions>
            <button
              type="button"
              class="adm-btn adm-btn--icon"
              :title="t('admin:metrics.enlarge')"
              :aria-label="`${t('admin:metrics.enlarge')}, ${chart.title}`"
              @click="largeId = chart.id"
            >
              <i class="ph ph-arrows-out-simple" aria-hidden="true"></i>
            </button>
          </template>
        </ChartBlock>
        <SplitTable
          v-for="table in tables"
          :key="table.title"
          class="ch-block"
          :columns="table.columns"
          :rows="table.rows"
        >
          <template #title>{{ t(table.title) }}</template>
        </SplitTable>
      </div>
    </div>
    <Transition name="modal">
      <ModalWindow v-if="large && adm.metrics.axis" card="ch-window" @close="close">
        <ChartBlock
          large
          :chart="large"
          :axis="adm.metrics.axis"
          :hidden="hidden.get(large.id) ?? NONE"
          :picked="pickedOf(large)"
          @toggle="toggle(large, $event)"
          @pick="(at, of) => pick(large!, at, of)"
          @zoom="zoom"
        >
          <template #actions>
            <button
              type="button"
              class="adm-btn adm-btn--icon"
              :title="t('admin:metrics.export')"
              :aria-label="t('admin:metrics.export')"
              @click="adm.metrics.exportChart(large)"
            >
              <i class="ph ph-export" aria-hidden="true"></i>
            </button>
            <button
              type="button"
              class="adm-btn adm-btn--icon"
              :title="t('common:actions.close')"
              :aria-label="t('common:actions.close')"
              @click="close"
            >
              <i class="ph ph-x" aria-hidden="true"></i>
            </button>
          </template>
        </ChartBlock>
      </ModalWindow>
    </Transition>
    <ChartTip :tip="tip" />
  </div>
</template>
