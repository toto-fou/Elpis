<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MeasureCurve.vue — console: curve of a row, bars for what is counted (drawn as one outline when they are many), a line for a level; its base stops at the current slot. -->
<script setup lang="ts">
import { computed } from "vue";

import { heightOf, linePath, stepsPath } from "../../features/admin/figures";
import type { Curve } from "../../features/admin/measure-rows";

const props = defineProps<{ curve: Curve; label: string; elapsed: number; count: number }>();
/** Beyond it, bars are too thin to stand apart. */
const BARS_APART = 31;

const bars = computed(() => {
  const { kind, slots, failed, max } = props.curve;
  if (kind !== "bars" || slots.length > BARS_APART) return null;
  return slots.map((v, i) => {
    const lost = failed?.[i];
    if (!lost || !v) return { "--v": `${heightOf(v, max)}%` };
    // The failed part stands at the foot of the bar, apart from what went well.
    return { "--v": `${heightOf(v, max)}%`, "--r": `${(100 * lost) / v}%`, "--e": lost < v ? "2px" : "0px" };
  });
});
const paths = computed(() => {
  const { kind, slots, failed, max } = props.curve;
  if (kind === "bars") return { fill: stepsPath(slots, max), failed: failed && stepsPath(failed, max) };
  return { area: linePath(slots, max, true), line: linePath(slots, max) };
});
</script>

<template>
  <span class="mt-curve" role="img" :aria-label="label">
    <span v-if="bars" class="mt-bars"><i v-for="(bar, i) in bars" :key="i" :style="bar"></i></span>
    <svg v-else :viewBox="`0 0 ${count} 100`" preserveAspectRatio="none" aria-hidden="true">
      <path v-if="paths.fill" class="mt-fill" :d="paths.fill" />
      <path v-if="paths.failed" class="mt-failed" :d="paths.failed" />
      <path v-if="paths.area" class="mt-area" :d="paths.area" />
      <path v-if="paths.line" class="mt-line" :d="paths.line" />
    </svg>
    <i class="mt-base" :style="{ width: `${(100 * elapsed) / count}%` }"></i>
  </span>
</template>
