<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/EditorScene.vue — the editor's canvas: the image with the open tool's preview, crop frame or zone on top, zoom control; the picked AI variant while results are shown, the original while comparing. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import { pixelDensity, scheduleDraw } from "../../../features/common/crop-dom";
import { drawPreview } from "../../../features/studio/editor/canvas";
import { useImageEditor } from "../../../features/studio/editor/domain";
import {
  cropRatioValue,
  dragCrop,
  fitZoom,
  straightenedSize,
  zoomIn,
  zoomOut,
} from "../../../features/studio/editor/geometry";
import type { Dimensions } from "../../../features/common/crop";
import type { CropHandle, Rect } from "../../../features/studio/editor/geometry";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import ZoneLayer from "./ZoneLayer.vue";

const editor = useImageEditor();
const scroller = ref<HTMLElement | null>(null);
const stage = ref<HTMLElement | null>(null);
const display = ref<HTMLCanvasElement | null>(null);
const available = ref<Dimensions>({ width: 0, height: 0 });
/** `null`: fit to the window. */
const zoom = ref<number | null>(null);

const ready = computed(() => editor.load.state === "ready");
const variant = computed(() => (editor.compare ? null : editor.view.shown));
const source = computed(() =>
  editor.compare ? editor.base : (variant.value?.picture.source ?? editor.committed),
);
const sourceSize = computed(() =>
  editor.compare ? editor.baseSize : (variant.value?.picture.dimensions ?? editor.size),
);
const preview = computed(() => (editor.compare || variant.value ? null : editor.preview));
const label = computed(() =>
  variant.value
    ? t("studio:editor.ai.variant", { index: variant.value.index + 1 })
    : editor.image.prompt || t("studio:editor.title"),
);
const shownSize = computed(() =>
  preview.value?.kind === "straighten"
    ? straightenedSize(sourceSize.value, preview.value.degrees)
    : sourceSize.value,
);
const scale = computed(() => zoom.value ?? fitZoom(shownSize.value, available.value));
const cssSize = computed(() => ({
  width: Math.max(1, Math.round(shownSize.value.width * scale.value)),
  height: Math.max(1, Math.round(shownSize.value.height * scale.value)),
}));
/** Canvas pixels: the screen's density, never more than the image's own. */
const backing = computed(() => {
  const f = Math.min(1, scale.value * pixelDensity());
  return {
    width: Math.max(1, Math.round(shownSize.value.width * f)),
    height: Math.max(1, Math.round(shownSize.value.height * f)),
  };
});
const percent = computed(() => Math.round(scale.value * 100));
/** The current image is the one on the canvas: the crop frame and the zone apply to it alone. */
const onCurrent = computed(() => ready.value && !editor.compare && !variant.value);
const showCrop = computed(() => onCurrent.value && editor.tool === "crop");
const showZone = computed(() => onCurrent.value && editor.tool === "zone");
const showGrid = computed(() => preview.value?.kind === "straighten");

let cancelDraw: (() => void) | null = null;
function draw(): void {
  cancelDraw = null;
  const canvas = display.value;
  const src = source.value;
  if (!canvas || !src) return;
  canvas.width = backing.value.width;
  canvas.height = backing.value.height;
  try {
    drawPreview(canvas, src, sourceSize.value, preview.value);
  } catch (e) {
    log.warnThrottled("studio:preview", "[studio] preview not drawn:", e);
  }
}
function requestDraw(): void {
  cancelDraw ??= scheduleDraw(draw);
}
watch([source, preview, backing, display], requestDraw);

let observer: ResizeObserver | null = null;
function measure(): void {
  const el = scroller.value;
  // Hidden behind another page, it has no size: the last one is kept.
  if (el?.clientWidth) available.value = { width: el.clientWidth - 56, height: el.clientHeight - 56 };
}
onMounted(() => {
  measure();
  if (scroller.value && typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(measure);
    observer.observe(scroller.value);
  }
  requestDraw();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  cancelDraw?.();
});

/** Image pixels per screen pixel of the stage. */
function perPixel(): number {
  const r = stage.value?.getBoundingClientRect();
  return r && r.width > 0 ? editor.size.width / r.width : 1;
}

const HANDLES: readonly Exclude<CropHandle, "move">[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const CURSORS: Readonly<Record<CropHandle, string>> = {
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  nw: "nwse-resize",
  se: "nwse-resize",
  move: "move",
};

const frameStyle = computed(() => {
  const r = editor.cropRect;
  const s = editor.size;
  return {
    left: `${(r.x / s.width) * 100}%`,
    top: `${(r.y / s.height) * 100}%`,
    width: `${(r.width / s.width) * 100}%`,
    height: `${(r.height / s.height) * 100}%`,
  };
});

function handleStyle(h: Exclude<CropHandle, "move">): Record<string, string> {
  const x = h.includes("w") ? "0%" : h.includes("e") ? "100%" : "50%";
  const y = h.includes("n") ? "0%" : h.includes("s") ? "100%" : "50%";
  return { left: x, top: y, cursor: CURSORS[h] };
}

let cropDrag: { handle: CropHandle; start: Rect; x: number; y: number; perPixel: number } | null = null;
function startCrop(e: PointerEvent, handle: CropHandle): void {
  if (!editor.canEdit || e.button !== 0) return;
  cropDrag = { handle, start: editor.cropRect, x: e.clientX, y: e.clientY, perPixel: perPixel() };
  if (e.currentTarget instanceof Element) e.currentTarget.setPointerCapture(e.pointerId);
  e.preventDefault();
}
function moveCrop(e: PointerEvent): void {
  const d = cropDrag;
  if (!d) return;
  const ratio = cropRatioValue(editor.cropRatio, editor.size);
  editor.cropRect = dragCrop(
    d.start,
    d.handle,
    (e.clientX - d.x) * d.perPixel,
    (e.clientY - d.y) * d.perPixel,
    ratio,
    editor.size,
  );
}
function endCrop(): void {
  cropDrag = null;
}

function zoomBy(direction: 1 | -1): void {
  zoom.value = direction === 1 ? zoomIn(scale.value) : zoomOut(scale.value);
}

const ICON =
  "w-7 h-7 rounded-md text-slate-600 hover:bg-slate-100 inline-flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
</script>

<template>
  <div class="relative bg-slate-100 overflow-hidden">
    <div ref="scroller" class="absolute inset-0 overflow-auto">
      <div class="min-w-full min-h-full w-max h-max grid place-items-center p-7">
        <div
          v-if="ready"
          ref="stage"
          class="relative shadow-xl"
          :style="{ width: `${cssSize.width}px`, height: `${cssSize.height}px` }"
          data-editor-stage
          @pointermove="moveCrop"
          @pointerup="endCrop"
          @pointercancel="endCrop"
        >
          <canvas ref="display" class="block w-full h-full" role="img" :aria-label="label"></canvas>
          <div v-if="showGrid" class="absolute inset-0 pointer-events-none" aria-hidden="true">
            <span class="absolute inset-y-0 left-1/3 border-l border-white/60"></span>
            <span class="absolute inset-y-0 left-2/3 border-l border-white/60"></span>
            <span class="absolute inset-x-0 top-1/3 border-t border-white/60"></span>
            <span class="absolute inset-x-0 top-2/3 border-t border-white/60"></span>
          </div>
          <div
            v-if="showCrop"
            class="absolute inset-0 overflow-hidden pointer-events-none"
            aria-hidden="true"
          >
            <div
              class="absolute"
              :style="{ ...frameStyle, boxShadow: '0 0 0 9999px rgb(2 6 23 / 0.55)' }"
            ></div>
          </div>
          <div
            v-if="showCrop"
            class="absolute touch-none"
            :style="{ ...frameStyle, cursor: 'move', outline: '1.5px solid #fff' }"
            role="group"
            :aria-label="t('studio:editor.crop.frame')"
            data-crop-frame
            @pointerdown="startCrop($event, 'move')"
          >
            <span class="absolute inset-y-0 left-1/3 border-l border-white/50 pointer-events-none"></span>
            <span class="absolute inset-y-0 left-2/3 border-l border-white/50 pointer-events-none"></span>
            <span class="absolute inset-x-0 top-1/3 border-t border-white/50 pointer-events-none"></span>
            <span class="absolute inset-x-0 top-2/3 border-t border-white/50 pointer-events-none"></span>
            <span
              v-for="h in HANDLES"
              :key="h"
              class="absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-sm bg-white shadow"
              :style="handleStyle(h)"
              :data-crop-handle="h"
              aria-hidden="true"
              @pointerdown.stop="startCrop($event, h)"
            ></span>
          </div>
          <div v-if="showZone" class="absolute inset-0 overflow-hidden">
            <ZoneLayer :pixels="backing" />
          </div>
          <span
            v-if="editor.compare"
            class="absolute left-2.5 top-2.5 px-2 rounded-md bg-slate-900/75 text-xs text-white"
            >{{ t("studio:editor.before") }}</span
          >
        </div>
        <p
          v-else-if="editor.load.state === 'loading'"
          role="status"
          class="flex items-center gap-2 text-sm text-slate-600"
        >
          <i class="ph ph-circle-notch animate-spin motion-reduce:animate-none" aria-hidden="true"></i
          >{{ t("studio:editor.loading") }}
        </p>
        <p
          v-else-if="editor.load.state === 'failed'"
          role="alert"
          class="flex items-center gap-2 text-sm text-red-700"
        >
          <i class="ph ph-warning" aria-hidden="true"></i>{{ editor.load.message }}
        </p>
      </div>
    </div>
    <div
      v-if="ready"
      class="absolute left-3.5 bottom-3 flex items-center gap-0.5 p-0.5 rounded-lg bg-white shadow-lg text-xs text-slate-600"
    >
      <button
        type="button"
        :class="ICON"
        :title="t('studio:editor.zoom.out')"
        :aria-label="t('studio:editor.zoom.out')"
        @click="zoomBy(-1)"
      >
        <i class="ph ph-minus" aria-hidden="true"></i>
      </button>
      <span class="min-w-[3.5em] text-center tabular-nums">{{
        t("studio:editor.zoom.level", { percent })
      }}</span>
      <button
        type="button"
        :class="ICON"
        :title="t('studio:editor.zoom.in')"
        :aria-label="t('studio:editor.zoom.in')"
        @click="zoomBy(1)"
      >
        <i class="ph ph-plus" aria-hidden="true"></i>
      </button>
      <button
        type="button"
        :class="ICON"
        :title="t('studio:editor.zoom.fit')"
        :aria-label="t('studio:editor.zoom.fit')"
        :aria-pressed="zoom === null ? 'true' : 'false'"
        @click="zoom = null"
      >
        <i class="ph ph-frame-corners" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
