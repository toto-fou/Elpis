<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/HoursMap.vue — Metrics: tokens of each hour of the day, a row for each day of the week, darker when there are more. -->
<script setup lang="ts">
import { inject, onBeforeUnmount } from "vue";

import { POINTED, writeTokens } from "../../features/admin/charts";
import type { HourRow } from "../../features/admin/measure-rows";
import { t } from "../../platform/i18n";

defineProps<{ rows: readonly HourRow[] }>();
const { tip } = inject(POINTED)!;
onBeforeUnmount(() => (tip.value = null));
/** An hour with a single token is still tinted. */
const tint = (share: number): string => `${share ? Math.round(12 + 88 * share) : 0}%`;
function say(e: PointerEvent, day: string, hour: number, value: number): void {
  tip.value = {
    x: e.clientX,
    y: e.clientY,
    title: `${day} ${t("admin:metrics.hour", { hour })}`,
    lines: [{ name: t("admin:metrics.tokens"), value: writeTokens(value), hue: 1 }],
  };
}
</script>

<template>
  <div class="ch-hours" role="img" :aria-label="t('admin:metrics.hours_label')" @pointerleave="tip = null">
    <template v-for="row in rows" :key="row.name">
      <span>{{ row.name }}</span>
      <i
        v-for="(cell, hour) in row.cells"
        :key="hour"
        :style="{ '--p': tint(cell.share) }"
        @pointermove="say($event, row.name, hour, cell.value)"
      ></i>
    </template>
    <span></span>
    <small v-for="hour in [0, 6, 12, 18]" :key="hour">{{ t("admin:metrics.hour", { hour }) }}</small>
  </div>
  <div class="ch-scale" aria-hidden="true">
    <span>{{ t("admin:metrics.less") }}</span><i></i><span>{{ t("admin:metrics.more") }}</span>
  </div>
</template>
