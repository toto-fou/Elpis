<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ChartBlock.vue — Metrics: a chart under its title, its main figure and its legend, whose names hide or show a series; `large`: on its own in a window, over its table. -->
<script setup lang="ts">
import { computed } from "vue";

import { hueColor, isEmpty, legendOf, tableOf, without } from "../../features/admin/charts";
import type { Chart, ChartAxis } from "../../features/admin/charts";
import { t } from "../../platform/i18n";
import ChartCanvas from "./ChartCanvas.vue";
import HoursMap from "./HoursMap.vue";

const props = defineProps<{
  chart: Chart;
  axis: ChartAxis;
  /** Keys of the series hidden. */
  hidden: ReadonlySet<string>;
  picked?: string | undefined;
  large?: boolean;
}>();
defineEmits<{
  toggle: [key: string];
  pick: [at: number, of: number];
  zoom: [from: number, to: number];
}>();
const empty = computed(() => isEmpty(props.chart));
const legend = computed(() => (empty.value ? [] : legendOf(props.chart)));
const shown = computed(() => (props.chart.kind === "hours" ? null : without(props.chart, props.hidden)));
const table = computed(() => (props.large ? tableOf(props.chart, props.axis) : null));
</script>

<template>
  <section class="ch-block" :data-chart="chart.id" :data-size="chart.size" :aria-label="chart.title">
    <header>
      <h2>{{ chart.title }}</h2>
      <b v-if="chart.figure">{{ chart.figure }}</b>
      <span :title="chart.note">{{ chart.note }}</span>
      <slot name="actions"></slot>
    </header>
    <div v-if="legend.length" class="ch-legend">
      <button
        v-for="line in legend"
        :key="line.key"
        type="button"
        :aria-pressed="!hidden.has(line.key)"
        :title="t('admin:metrics.toggle')"
        @click="$emit('toggle', line.key)"
      >
        <i
          :class="{ 'is-line': line.as, 'is-dashed': line.dashed }"
          :style="{ '--c': hueColor(line.hue) }"
          aria-hidden="true"
        ></i
        >{{ line.name }}
      </button>
    </div>
    <p v-if="empty" class="ch-empty">{{ chart.nothing ?? t("admin:metrics.nothing") }}</p>
    <HoursMap v-else-if="chart.kind === 'hours'" :rows="chart.rows" />
    <ChartCanvas
      v-else-if="shown"
      :chart="shown"
      :axis="axis"
      :picked="picked"
      @pick="(at, of) => $emit('pick', at, of)"
      @zoom="(from, to) => $emit('zoom', from, to)"
    />
    <div v-if="table" class="ch-table custom-scrollbar" tabindex="0">
      <table>
        <thead>
          <tr>
            <th v-for="(name, i) in table.head" :key="i" scope="col">{{ name }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in table.rows" :key="i">
            <component :is="j ? 'td' : 'th'" v-for="(cell, j) in row" :key="j" :scope="j ? undefined : 'row'">
              {{ cell }}
            </component>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
