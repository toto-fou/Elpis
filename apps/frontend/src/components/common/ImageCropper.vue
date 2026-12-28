<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/ImageCropper.vue — dialog to crop an image before sending it: square frame (round or square preview), drag, zoom, fit, fill, quarter turn, resized output. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from "vue";

import {
  keyAction,
  fit,
  OUTPUT_SIDE,
  pan,
  scaleForLevel,
  fillScale,
  initialState,
  zoomLevel,
  ZOOM_STEP,
  fill,
  rotate,
  zoomAt,
  zoomBy,
} from "../../features/common/crop";
import type { CropState, Point } from "../../features/common/crop";
import {
  decodeImage,
  pixelDensity,
  drawCrop,
  listenWindowKeys,
  activeElement,
  CropError,
  exportCrop,
  scheduleDraw,
} from "../../features/common/crop-dom";
import type { DecodedImage } from "../../features/common/crop-dom";
import { t } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";

const props = withDefaults(
  defineProps<{
    file: Blob | null;
    heading: string;
    shape?: "round" | "square";
    side?: number;
    fileName?: string;
  }>(),
  { shape: "round", side: OUTPUT_SIDE, fileName: "image" },
);
const emit = defineEmits<{
  confirm: [file: File];
  cancel: [];
  error: [message: string];
}>();

const SCENE = 288;
const FRAME = 224;
const MARGIN = (SCENE - FRAME) / 2;
const LEVELS = 1000;
const FOCUSABLES = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const ids = { title: useId(), help: useId() };
const box = ref<HTMLElement | null>(null);
const scene = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
const image = shallowRef<DecodedImage | null>(null);
const state = shallowRef<CropState | null>(null);
const busy = ref(false);
const message = ref("");
const dragging = ref(false);
const pointers = new Map<number, Point>();
let generation = 0;
let cancelDraw: (() => void) | null = null;
let removeKeys: (() => void) | null = null;
let focusBefore: HTMLElement | null = null;

const isOpen = computed(() => props.file !== null);
useLayer(() => isOpen.value, cancel);
const level = computed(() => (state.value ? Math.round(zoomLevel(state.value) * LEVELS) : 0));
const percent = computed(() =>
  state.value ? Math.round((state.value.scale / fillScale(state.value)) * 100) : 100,
);

/** Redraws the preview on the next animation frame (a single request pending). */
function redraw(): void {
  if (cancelDraw) return;
  cancelDraw = scheduleDraw(() => {
    cancelDraw = null;
    const c = canvas.value;
    const img = image.value;
    const e = state.value;
    if (!c || !img || !e) return;
    const dpr = pixelDensity();
    const side = Math.round(SCENE * dpr);
    if (c.width !== side) c.width = c.height = side;
    const ctx = c.getContext("2d");
    if (ctx) drawCrop(ctx, img, e, side, FRAME * dpr);
  });
}

function setState(e: CropState): void {
  state.value = e;
  redraw();
}

/** Pointer position relative to the frame's center. */
function relative(ev: { clientX: number; clientY: number }): Point {
  const r = scene.value?.getBoundingClientRect();
  if (!r) return { x: 0, y: 0 };
  return { x: ev.clientX - r.left - r.width / 2, y: ev.clientY - r.top - r.height / 2 };
}

function onPointerDown(ev: PointerEvent): void {
  if (!state.value || (ev.pointerType === "mouse" && ev.button !== 0)) return;
  scene.value?.setPointerCapture?.(ev.pointerId);
  pointers.set(ev.pointerId, relative(ev));
  dragging.value = true;
  scene.value?.focus();
}

/** One finger or the mouse pans; two fingers zoom around their midpoint and pan with it. */
function onPointerMove(ev: PointerEvent): void {
  const before = pointers.get(ev.pointerId);
  const e = state.value;
  if (!before || !e) return;
  const after = relative(ev);
  const others = [...pointers.entries()].filter(([id]) => id !== ev.pointerId).map(([, p]) => p);
  pointers.set(ev.pointerId, after);
  const other = others[0];
  if (other === undefined) {
    setState(pan(e, after.x - before.x, after.y - before.y));
    return;
  }
  const d0 = Math.hypot(before.x - other.x, before.y - other.y);
  const d1 = Math.hypot(after.x - other.x, after.y - other.y);
  const m0 = { x: (before.x + other.x) / 2, y: (before.y + other.y) / 2 };
  const m1 = { x: (after.x + other.x) / 2, y: (after.y + other.y) / 2 };
  const zoomed = d0 > 0 ? zoomBy(e, d1 / d0, m0) : e;
  setState(pan(zoomed, m1.x - m0.x, m1.y - m0.y));
}

function onPointerUp(ev: PointerEvent): void {
  pointers.delete(ev.pointerId);
  dragging.value = pointers.size > 0;
}

function onWheel(ev: WheelEvent): void {
  if (!state.value) return;
  const delta = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
  setState(zoomBy(state.value, Math.exp(-delta * 0.002), relative(ev)));
}

function onSlider(ev: Event): void {
  if (!state.value || !(ev.target instanceof HTMLInputElement)) return;
  setState(zoomAt(state.value, scaleForLevel(state.value, Number(ev.target.value) / LEVELS)));
}

function zoomButton(factor: number): void {
  if (state.value) setState(zoomBy(state.value, factor));
}

function applyTo(f: (e: CropState) => CropState): void {
  if (state.value) setState(f(state.value));
}

/** Arrows and +/- on the image area (the slider and the buttons keep their keys). */
function onSceneKey(ev: KeyboardEvent): void {
  const a = keyAction(ev.key, ev.shiftKey);
  if (!a || a.type === "cancel" || !state.value || ev.ctrlKey || ev.metaKey || ev.altKey) return;
  ev.preventDefault();
  setState(a.type === "pan" ? pan(state.value, a.dx, a.dy) : zoomBy(state.value, a.factor));
}

/** In capture on the window, before the global keyboard: Escape cancels here only, Tab stays inside the dialog. */
function onGlobalKey(ev: KeyboardEvent): void {
  if (!isOpen.value) return;
  if (ev.key === "Escape") {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    cancel();
    return;
  }
  if (ev.key !== "Tab" || !box.value) return;
  ev.stopImmediatePropagation();
  const list = [...box.value.querySelectorAll<HTMLElement>(FOCUSABLES)];
  const first = list[0];
  const last = list[list.length - 1];
  if (!first || !last) return;
  const active = activeElement();
  if (!box.value.contains(active)) {
    ev.preventDefault();
    first.focus();
  } else if (ev.shiftKey && active === first) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && active === last) {
    ev.preventDefault();
    first.focus();
  }
}

function cancel(): void {
  if (!busy.value) emit("cancel");
}

async function confirm(): Promise<void> {
  if (!image.value || !state.value || busy.value) return;
  busy.value = true;
  message.value = "";
  try {
    emit("confirm", await exportCrop(image.value, state.value, props.side, props.fileName));
  } catch (e) {
    message.value = e instanceof CropError ? e.message : t("common:crop.errors.prepare_failed");
  } finally {
    busy.value = false;
  }
}

/** Decodes each new file; a result that arrives after another choice is ignored. */
async function load(file: Blob): Promise<void> {
  const g = ++generation;
  try {
    const img = await decodeImage(file);
    if (g !== generation) return;
    image.value = img;
    setState(initialState(img.dimensions, FRAME));
    await nextTick();
    redraw();
  } catch (e) {
    if (g !== generation) return;
    emit("error", e instanceof CropError ? e.message : t("common:crop.errors.unreadable_short"));
  }
}

watch(
  () => props.file,
  (file, before) => {
    image.value = null;
    state.value = null;
    message.value = "";
    pointers.clear();
    dragging.value = false;
    if (!file) {
      generation++;
      removeKeys?.();
      removeKeys = null;
      if (before && focusBefore?.isConnected) focusBefore.focus();
      return;
    }
    if (!removeKeys) {
      focusBefore = activeElement();
      removeKeys = listenWindowKeys(onGlobalKey);
    }
    void nextTick(() => scene.value?.focus());
    void load(file);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  generation++;
  removeKeys?.();
  cancelDraw?.();
});
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="isOpen"
        class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
        @click.self="cancel"
      >
        <div
          ref="box"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="ids.title"
          :aria-describedby="ids.help"
          class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-sm overflow-hidden flex flex-col"
        >
          <div class="px-5 py-4 border-b border-slate-100 flex justify-between items-center">
            <h2 :id="ids.title" class="text-base font-semibold text-slate-800">{{ props.heading }}</h2>
            <button
              type="button"
              :aria-label="t('common:crop.cancel_label')"
              class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors flex items-center justify-center"
              @click="cancel"
            >
              <i class="ph ph-x text-lg" aria-hidden="true"></i>
            </button>
          </div>

          <div class="p-5 space-y-4">
            <div
              ref="scene"
              tabindex="0"
              data-recadrage-scene
              :aria-label="t('common:crop.image_label')"
              :aria-describedby="ids.help"
              class="relative mx-auto overflow-hidden rounded-xl bg-slate-800 select-none outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              :style="{
                width: SCENE + 'px',
                height: SCENE + 'px',
                touchAction: 'none',
                cursor: state ? (dragging ? 'grabbing' : 'grab') : 'progress',
              }"
              @pointerdown="onPointerDown"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerUp"
              @wheel.prevent="onWheel"
              @keydown="onSceneKey"
            >
              <canvas ref="canvas" class="absolute inset-0 w-full h-full" aria-hidden="true"></canvas>
              <div
                class="absolute pointer-events-none ring-2 ring-white/80"
                :class="props.shape === 'round' ? 'rounded-full' : 'rounded-lg'"
                :style="{
                  left: MARGIN + 'px',
                  top: MARGIN + 'px',
                  width: FRAME + 'px',
                  height: FRAME + 'px',
                  boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.6)',
                }"
                aria-hidden="true"
              ></div>
              <div v-if="!state" class="absolute inset-0 flex items-center justify-center text-white/80">
                <i class="ph ph-spinner-gap animate-spin text-2xl" aria-hidden="true"></i>
                <span class="sr-only">{{ t("common:crop.loading") }}</span>
              </div>
            </div>
            <p :id="ids.help" class="text-[11px] text-slate-500 text-center leading-snug">
              {{ t("common:crop.help") }}
            </p>

            <div class="flex items-center gap-2">
              <button
                type="button"
                :aria-label="t('common:crop.zoom_out')"
                :disabled="!state"
                class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center disabled:opacity-50"
                @click="zoomButton(1 / ZOOM_STEP)"
              >
                <i class="ph ph-minus" aria-hidden="true"></i>
              </button>
              <input
                type="range"
                min="0"
                :max="LEVELS"
                step="1"
                :value="level"
                :disabled="!state"
                :aria-label="t('common:crop.zoom')"
                :aria-valuetext="t('common:crop.percent', { value: percent })"
                class="flex-1 accent-blue-600"
                @input="onSlider"
              />
              <button
                type="button"
                :aria-label="t('common:crop.zoom_in')"
                :disabled="!state"
                class="w-8 h-8 rounded-lg hover:bg-slate-100 text-slate-500 flex items-center justify-center disabled:opacity-50"
                @click="zoomButton(ZOOM_STEP)"
              >
                <i class="ph ph-plus" aria-hidden="true"></i>
              </button>
              <span
                class="w-12 text-right text-[11px] font-mono tabular-nums text-slate-500"
                aria-hidden="true"
                >{{ t("common:crop.percent", { value: percent }) }}</span
              >
            </div>

            <div class="flex items-center justify-center gap-1.5 flex-wrap">
              <button
                type="button"
                :disabled="!state"
                :title="t('common:crop.fit_title')"
                class="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors disabled:opacity-50"
                @click="applyTo(fit)"
              >
                {{ t("common:crop.fit") }}
              </button>
              <button
                type="button"
                :disabled="!state"
                :title="t('common:crop.fill_title')"
                class="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors disabled:opacity-50"
                @click="applyTo(fill)"
              >
                {{ t("common:crop.fill") }}
              </button>
              <button
                type="button"
                :disabled="!state"
                :aria-label="t('common:crop.rotate_left')"
                :title="t('common:crop.rotate_left')"
                class="w-8 h-8 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-slate-600 flex items-center justify-center transition-colors disabled:opacity-50"
                @click="applyTo((e) => rotate(e, -1))"
              >
                <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
              </button>
              <button
                type="button"
                :disabled="!state"
                :aria-label="t('common:crop.rotate_right')"
                :title="t('common:crop.rotate_right')"
                class="w-8 h-8 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-slate-600 flex items-center justify-center transition-colors disabled:opacity-50"
                @click="applyTo((e) => rotate(e, 1))"
              >
                <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
              </button>
            </div>

            <p v-if="message" role="alert" class="text-xs text-red-600 bg-red-500/10 rounded-lg px-3 py-2">
              {{ message }}
            </p>
          </div>

          <div class="px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
            <button
              type="button"
              :disabled="busy"
              class="px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors disabled:opacity-50"
              @click="cancel"
            >
              {{ t("common:actions.cancel") }}
            </button>
            <button
              type="button"
              :disabled="!state || busy"
              class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50 inline-flex items-center gap-1.5"
              @click="confirm"
            >
              <i v-if="busy" class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i>
              {{ t("common:crop.confirm") }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
