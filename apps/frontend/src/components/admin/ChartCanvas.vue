<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ChartCanvas.vue — Metrics: a chart drawn by ECharts, and over it the slot under the pointer, on every chart of the page at once; a click picks a point, a drag picks days. -->
<script setup lang="ts">
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";

import { chartOption, SHORTEST_S } from "../../features/admin/chart-options";
import type { Inks } from "../../features/admin/chart-options";
import { hueColor, POINTED, wordsOf } from "../../features/admin/charts";
import type { ChartAxis, DrawnChart, Hue } from "../../features/admin/charts";
import { chartLocale, loadEcharts } from "../../platform/echarts";
import type { Echarts, EchartsChart } from "../../platform/echarts";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { reducedMotion } from "../../platform/motion";

const props = defineProps<{ chart: DrawnChart; axis: ChartAxis; picked?: string | undefined }>();
const emit = defineEmits<{ pick: [at: number, of: number]; zoom: [from: number, to: number] }>();
const HUES: readonly Hue[] = [1, 2, 3, 4, 5, "other", "bad"];
const GRID = { gridIndex: 0 };
/** Farthest a run can be from the pointer, in pixels. */
const NEAR = 24;

const pointed = inject(POINTED)!;
const host = useTemplateRef<HTMLElement>("host");
const probe = useTemplateRef<HTMLElement>("probe");
const drawn = shallowRef<EchartsChart | null>(null);
/** Moves on when the drawing changes: what is placed over it is placed again. */
const turn = ref(0);
const from = ref<number | null>(null);
const near = shallowRef<{ at: number; of: number; x: number; y: number } | null>(null);

/** Colours as the browser computes them: a canvas knows no variable. */
function inksOf(el: HTMLElement): Inks {
  const color = (value: string): string => {
    el.style.color = value;
    return globalThis.getComputedStyle(el).color;
  };
  return {
    hue: Object.fromEntries(HUES.map((hue) => [hue, color(hueColor(hue))])) as Inks["hue"],
    text: color("var(--text-900)"),
    quiet: color("var(--ch-quiet)"),
    rule: color("var(--ch-rule)"),
    ground: color("var(--ch-ground)"),
    font: globalThis.getComputedStyle(el).fontFamily,
  };
}
let still = reducedMotion();
function draw(): void {
  if (!drawn.value || !probe.value || !host.value) return;
  const moving = !still && props.axis.step !== "live";
  const drawing = { inks: inksOf(probe.value), width: host.value.clientWidth, moving, picked: props.picked };
  drawn.value.setOption(chartOption(props.chart, props.axis, drawing), { notMerge: true });
  // Only what is seen for the first time grows.
  still = true;
  near.value = null;
  turn.value += 1;
}
watch(() => [props.chart, props.axis, props.picked], draw);

let sizes: ResizeObserver | undefined;
let skins: MutationObserver | undefined;
let left = false;
const failed = ref(false);
function start(library: Echarts): void {
  if (left || !host.value) return;
  drawn.value = library.init(host.value, null, { renderer: "canvas", locale: chartLocale() });
  draw();
  sizes = new ResizeObserver(() => {
    const [el, chart] = [host.value, drawn.value];
    if (!el || !chart || (chart.getWidth() === el.clientWidth && chart.getHeight() === el.clientHeight))
      return;
    chart.resize();
    turn.value += 1;
  });
  sizes.observe(host.value);
  skins = new MutationObserver(draw);
  skins.observe(globalThis.document.body, { attributeFilter: ["class", "style"] });
}
onMounted(() => {
  loadEcharts().then(start, (err: unknown) => {
    log.warn("[admin] charts cannot be drawn", err);
    failed.value = true;
  });
});
onBeforeUnmount(() => {
  left = true;
  sizes?.disconnect();
  skins?.disconnect();
  drawn.value?.dispose();
  drawn.value = null;
  pointed.tip.value = null;
});

// ── What the pointer is on ──────────────────────────────────────────────────
/** The run nearest to a place, by where each one is drawn. */
function runNear(x: number, y: number): typeof near.value {
  if (props.chart.kind !== "cloud" || !drawn.value) return null;
  const chart = drawn.value;
  let best: { at: number; of: number; x: number; y: number } | null = null;
  let least = NEAR;
  props.chart.lines.forEach(({ runs }, of) =>
    runs.forEach((run, at) => {
      const [px = 0, py = 0] = chart.convertToPixel(GRID, [
        run.input_tokens,
        Math.max(SHORTEST_S, run.seconds),
      ]);
      const away = Math.hypot(px - x, py - y);
      if (away < least) [best, least] = [{ at, of, x: px, y: py }, away];
    }),
  );
  return best;
}
/** Slot, bar or stretch under a place. */
function under(x: number, y: number): number | null {
  const chart = drawn.value;
  if (!chart?.containPixel(GRID, props.chart.kind === "rank" ? [chart.getWidth() / 2, y] : [x, y]))
    return null;
  const [across = 0, down = 0] = chart.convertFromPixel(GRID, [x, y]);
  const at = Math.round(props.chart.kind === "rank" ? down : across);
  return props.chart.kind === "time" && at >= props.axis.elapsed ? null : at;
}
const placeIn = (e: PointerEvent): [number, number] => {
  const { left: x, top: y } = host.value!.getBoundingClientRect();
  return [e.clientX - x, e.clientY - y];
};
function onMove(e: PointerEvent): void {
  const [x, y] = placeIn(e);
  let at: number | null;
  let of = 0;
  if (props.chart.kind === "cloud") {
    near.value = runNear(x, y);
    at = near.value?.at ?? null;
    of = near.value?.of ?? 0;
  } else at = under(x, y);
  if (props.chart.kind === "time") pointed.slot.value = at;
  pointed.tip.value =
    at === null ? null : { x: e.clientX, y: e.clientY, ...wordsOf(props.chart, props.axis, at, of) };
}
function leave(): void {
  pointed.slot.value = pointed.tip.value = near.value = from.value = null;
}
/** Days can be taken together; hours are opened one at a time. */
const spans = computed(() => props.chart.kind === "time" && ["day", "week"].includes(props.axis.step));
function onDown(e: PointerEvent): void {
  if (e.button || !spans.value) return;
  from.value = under(...placeIn(e));
}
function onUp(e: PointerEvent): void {
  if (e.button) return;
  const start = from.value;
  from.value = null;
  if (props.chart.kind === "cloud") {
    if (near.value) emit("pick", near.value.at, near.value.of);
    return;
  }
  const at = under(...placeIn(e));
  if (at === null) return;
  if (start !== null && start !== at) emit("zoom", start, at);
  else emit("pick", at, 0);
}

// ── What is placed over the drawing ─────────────────────────────────────────
function xOf(slot: number): number {
  return drawn.value?.convertToPixel(GRID, [slot, 0])[0] ?? 0;
}
const line = computed(() => {
  const slot = pointed.slot.value;
  const shown = turn.value && props.chart.kind === "time" && slot !== null && slot < props.axis.count;
  return shown ? { translate: `${xOf(slot)}px` } : null;
});
const band = computed(() => {
  const [start, slot] = [from.value, pointed.slot.value];
  if (start === null || slot === null || start === slot) return null;
  const ends = [xOf(start), xOf(slot)];
  return { translate: `${Math.min(...ends)}px`, width: `${Math.abs(ends[0]! - ends[1]!)}px` };
});
const canPick = computed(
  () =>
    (props.chart.kind === "time" && props.axis.step !== "live") ||
    (props.chart.kind === "rank" && !!props.chart.by) ||
    near.value !== null,
);
</script>

<template>
  <div
    class="ch-canvas"
    :class="{ 'is-pickable': canPick }"
    @pointermove="onMove"
    @pointerleave="leave"
    @pointerdown="onDown"
    @pointerup="onUp"
  >
    <div ref="host" role="img" :aria-label="[chart.title, chart.figure].filter(Boolean).join(' : ')"></div>
    <p v-if="failed" class="ch-empty">{{ t("admin:metrics.no_chart") }}</p>
    <i ref="probe" hidden></i>
    <i v-if="band" class="ch-band" :style="band"></i>
    <i v-if="line" class="ch-line" :style="line"></i>
    <i v-if="near" class="ch-ring" :style="{ translate: `${near.x}px ${near.y}px` }"></i>
  </div>
</template>
