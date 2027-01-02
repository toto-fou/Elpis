<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MeasureRow.vue — console: a measure on one line (name, figure, curve, peak), what the page unfolds under it; its figure is that of the slot read on the axis. -->
<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";

import { AXIS } from "../../features/admin/activity";
import { glued } from "../../features/admin/figures";
import type { Row } from "../../features/admin/measure-rows";
import { t } from "../../platform/i18n";
import MeasureCurve from "./MeasureCurve.vue";

/** `foldable`: what unfolds comes from the page, in the slot `under`. */
const props = defineProps<{ row: Row; foldable?: boolean }>();
const open = defineModel<boolean>("open", { default: false });
const { timeline, at } = inject(AXIS)!;
/** What stands under it is drawn from the first time it is asked for. */
const drawn = ref(open.value);
watch(open, () => (drawn.value = true));

const figure = computed(() => props.row.read(at.value));
const state = computed(() => props.row.state(at.value));
const peakAt = computed(() => {
  const { peak } = props.row;
  return peak ? t("admin:metrics.peak_at", { value: peak.text, slot: timeline.value.name(peak.slot) }) : "";
});
const label = computed(() =>
  [`${props.row.name}, ${glued(props.row.read(null))}`, peakAt.value].filter(Boolean).join(" · "),
);
</script>

<template>
  <div class="mt-group" :class="{ 'is-open': open }">
    <div
      class="mt-row"
      :class="{ 'is-failure': row.curve.failure }"
      :data-state="state || undefined"
      data-lane
    >
      <component
        :is="foldable ? 'button' : 'span'"
        class="mt-name"
        v-bind="foldable ? { type: 'button', 'aria-expanded': open } : {}"
        :title="row.help"
        @click="foldable && (open = !open)"
      >
        <i v-if="foldable" class="ph ph-caret-right mt-caret" aria-hidden="true"></i>
        <span>{{ row.name }}</span>
        <i v-if="state" class="ph ph-warning mt-sign" aria-hidden="true"></i>
      </component>
      <b class="mt-value">{{ figure[0] }}</b>
      <span class="mt-unit">{{ figure[1] }}</span>
      <MeasureCurve :curve="row.curve" :label="label" :elapsed="timeline.elapsed" :count="timeline.count" />
      <slot name="cells">
        <span class="mt-peak" :title="peakAt || undefined">{{ row.peak?.text }}</span>
      </slot>
    </div>
    <div v-if="foldable" class="mt-fold">
      <div class="mt-under">
        <slot v-if="drawn" name="under"></slot>
      </div>
    </div>
  </div>
</template>
