<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/ZoneLayer.vue — the AI edit's zone over the image: rectangle, lasso, brush and eraser with the pointer, shown as a translucent layer. -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

import { pixelDensity } from "../../../features/common/crop-dom";
import { context2d } from "../../../features/studio/editor/canvas";
import { useImageEditor } from "../../../features/studio/editor/domain";
import type { Point } from "../../../features/common/crop";
import type { ZoneShape } from "../../../features/studio/editor/zone";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

const editor = useImageEditor();
const layer = ref<HTMLCanvasElement | null>(null);
const cursor = ref<{ x: number; y: number } | null>(null);
const brushing = computed(() => editor.zoneMode === "brush" || editor.zoneMode === "eraser");

/** The shape being drawn, its points gathered as the pointer moves. */
let draft: { shape: ZoneShape; points: Point[]; start: Point } | null = null;

function box(): DOMRect | null {
  const r = layer.value?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? r : null;
}

function toImage(e: PointerEvent, r: DOMRect): Point {
  return {
    x: ((e.clientX - r.left) / r.width) * editor.size.width,
    y: ((e.clientY - r.top) / r.height) * editor.size.height,
  };
}

function trace(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
}

function paint(ctx: CanvasRenderingContext2D, s: ZoneShape): void {
  ctx.globalCompositeOperation = s.kind === "stroke" && s.erase ? "destination-out" : "source-over";
  if (s.kind === "rectangle") ctx.fillRect(s.rect.x, s.rect.y, s.rect.width, s.rect.height);
  else if (s.kind === "lasso") {
    trace(ctx, s.points);
    ctx.closePath();
    ctx.fill("evenodd");
  } else if (s.points.length === 1 && s.points[0]) {
    ctx.beginPath();
    ctx.arc(s.points[0].x, s.points[0].y, s.radius, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.lineWidth = s.radius * 2;
    trace(ctx, s.points);
    ctx.stroke();
  }
}

function redraw(): void {
  const canvas = layer.value;
  const r = box();
  if (!canvas || !r) return;
  const density = pixelDensity();
  canvas.width = Math.max(1, Math.round(r.width * density));
  canvas.height = Math.max(1, Math.round(r.height * density));
  try {
    const ctx = context2d(canvas);
    const k = canvas.width / editor.size.width;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.fillStyle = "#ef4444";
    ctx.strokeStyle = "#ef4444";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of editor.zone) paint(ctx, s);
    if (draft) paint(ctx, draft.shape);
  } catch (e) {
    log.warnThrottled("studio:zone", "[studio] zone not drawn:", e);
  }
}
watch(() => [editor.zone, editor.size], redraw);
onMounted(redraw);

function rectangleFrom(a: Point, b: Point): ZoneShape {
  return {
    kind: "rectangle",
    rect: {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(b.x - a.x),
      height: Math.abs(b.y - a.y),
    },
  };
}

function shapeOf(points: Point[], start: Point, last: Point, radius: number): ZoneShape {
  switch (editor.zoneMode) {
    case "rectangle":
      return rectangleFrom(start, last);
    case "lasso":
      return { kind: "lasso", points };
    case "brush":
    case "eraser":
      return { kind: "stroke", points, radius, erase: editor.zoneMode === "eraser" };
    default: {
      const unknown: never = editor.zoneMode;
      throw new Error(`[studio] unknown zone mode: ${String(unknown)}`);
    }
  }
}

/** Brush radius in image pixels: the slider is a diameter in screen pixels. */
function radius(r: DOMRect): number {
  return (editor.brushSize / 2) * (editor.size.width / r.width);
}

function start(e: PointerEvent): void {
  const r = box();
  if (!r || !editor.canEdit || e.button !== 0) return;
  const p = toImage(e, r);
  const points = [p];
  draft = { shape: shapeOf(points, p, p, radius(r)), points, start: p };
  layer.value?.setPointerCapture(e.pointerId);
  e.preventDefault();
  redraw();
}

function move(e: PointerEvent): void {
  const r = box();
  if (!r) return;
  cursor.value = { x: e.clientX - r.left, y: e.clientY - r.top };
  if (!draft) return;
  const p = toImage(e, r);
  const prev = draft.points[draft.points.length - 1];
  if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < editor.size.width / r.width) return;
  draft.points.push(p);
  draft.shape = shapeOf(draft.points, draft.start, p, radius(r));
  redraw();
}

/** A shape too small to mean anything (a click with the rectangle or lasso) is dropped. */
function finish(): void {
  const d = draft;
  draft = null;
  if (!d) return;
  const s = d.shape;
  const kept =
    s.kind === "rectangle"
      ? s.rect.width >= 2 && s.rect.height >= 2
      : s.kind === "lasso"
        ? s.points.length >= 3
        : true;
  if (kept) editor.zone = [...editor.zone, s];
  else redraw();
}

function cancel(): void {
  draft = null;
  redraw();
}
</script>

<template>
  <canvas
    ref="layer"
    class="absolute inset-0 w-full h-full opacity-50 touch-none"
    :class="brushing ? 'cursor-none' : 'cursor-crosshair'"
    role="img"
    :aria-label="t('studio:editor.zone.canvas')"
    data-zone-layer
    @pointerdown="start"
    @pointermove="move"
    @pointerup="finish"
    @pointercancel="cancel"
    @pointerleave="cursor = null"
  ></canvas>
  <span
    v-if="brushing && cursor"
    class="absolute rounded-full border border-white pointer-events-none -translate-x-1/2 -translate-y-1/2"
    :style="{
      left: `${cursor.x}px`,
      top: `${cursor.y}px`,
      width: `${editor.brushSize}px`,
      height: `${editor.brushSize}px`,
      boxShadow: '0 0 0 1px rgb(0 0 0 / 0.4)',
    }"
    aria-hidden="true"
  ></span>
</template>
