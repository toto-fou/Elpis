<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/RetouchOptions.vue — settings of the open retouch (crop, rotate and straighten, adjust, size), the list of applied changes, reset and apply. -->
<script setup lang="ts">
import { computed } from "vue";

import { useImageEditor } from "../../../features/studio/editor/domain";
import { CROP_RATIOS } from "../../../features/studio/editor/geometry";
import type { CropRatio } from "../../../features/studio/editor/geometry";
import type { Adjustments } from "../../../features/studio/editor/operations";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import EditorSlider from "./EditorSlider.vue";

const editor = useImageEditor();

const TITLES: Readonly<Record<"crop" | "rotate" | "adjust" | "resize", TextKey>> = {
  crop: "studio:editor.tool.crop",
  rotate: "studio:editor.tool.rotate",
  adjust: "studio:editor.tool.adjust",
  resize: "studio:editor.tool.resize",
};
const title = computed(() =>
  editor.tool === "instruction" || editor.tool === "zone" ? "" : t(TITLES[editor.tool]),
);
const ADJUSTMENTS: readonly { readonly key: keyof Adjustments; readonly label: TextKey }[] = [
  { key: "brightness", label: "studio:editor.adjust.brightness" },
  { key: "contrast", label: "studio:editor.adjust.contrast" },
  { key: "saturation", label: "studio:editor.adjust.saturation" },
];
const PERCENTS = [25, 50, 75] as const;

function ratioLabel(r: CropRatio): string {
  if (r === "free") return t("studio:editor.crop.free");
  if (r === "original") return t("studio:editor.crop.original");
  return r;
}

const cropWidth = computed(() => Math.round(editor.cropRect.width));
const cropHeight = computed(() => Math.round(editor.cropRect.height));

function numberOf(e: Event): number {
  return e.target instanceof HTMLInputElement ? Number(e.target.value) : Number.NaN;
}

function setAdjustment(key: keyof Adjustments, value: number): void {
  editor.adjustments = { ...editor.adjustments, [key]: value };
}

const signed = (v: number): string => (v > 0 ? `+${v}` : String(v));

const CHIP =
  "h-7 px-2.5 rounded-md text-[12.5px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const CHIP_ON = "bg-blue-50 text-blue-700 font-semibold ring-1 ring-inset ring-blue-200";
const CHIP_OFF = "bg-slate-100 text-slate-700 hover:bg-slate-200";
const FIELD =
  "w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-800 tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const LABEL = "block mb-1 text-[12.5px] font-semibold text-slate-600";
const SECONDARY =
  "inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-slate-100 text-[13px] font-medium text-slate-800 hover:bg-slate-200 transition-colors disabled:opacity-45 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const PRIMARY =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 text-[13px] font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-45 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
</script>

<template>
  <div class="flex flex-col flex-1 min-h-0" :data-editor-options="editor.tool">
    <div class="px-4 pt-3.5 pb-1">
      <h3 class="text-sm font-semibold text-slate-900">{{ title }}</h3>
      <p v-if="editor.tool === 'crop'" class="mt-1 text-[12.5px] text-slate-500">
        {{ t("studio:editor.crop.hint") }}
      </p>
      <p v-else-if="editor.tool === 'resize'" class="mt-1 text-[12.5px] text-slate-500">
        {{ t("studio:editor.resize.hint") }}
      </p>
    </div>
    <div class="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3.5">
      <template v-if="editor.tool === 'crop'">
        <div>
          <span :class="LABEL">{{ t("studio:editor.crop.format") }}</span>
          <div class="flex flex-wrap gap-1.5" role="group" :aria-label="t('studio:editor.crop.format')">
            <button
              v-for="r in CROP_RATIOS"
              :key="r"
              type="button"
              :class="[CHIP, editor.cropRatio === r ? CHIP_ON : CHIP_OFF]"
              :aria-pressed="editor.cropRatio === r ? 'true' : 'false'"
              :disabled="!editor.canEdit"
              :data-crop-ratio="r"
              @click="editor.chooseCropRatio(r)"
            >
              {{ ratioLabel(r) }}
            </button>
          </div>
        </div>
        <div class="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <div>
            <label :class="LABEL" for="editor-crop-width">{{ t("studio:editor.width") }}</label>
            <input
              id="editor-crop-width"
              :class="FIELD"
              type="number"
              min="1"
              :max="editor.size.width"
              :value="cropWidth"
              :disabled="!editor.canEdit"
              @change="editor.setCropSide('width', numberOf($event))"
            />
          </div>
          <span class="pb-1.5 text-slate-500" aria-hidden="true">×</span>
          <div>
            <label :class="LABEL" for="editor-crop-height">{{ t("studio:editor.height") }}</label>
            <input
              id="editor-crop-height"
              :class="FIELD"
              type="number"
              min="1"
              :max="editor.size.height"
              :value="cropHeight"
              :disabled="!editor.canEdit"
              @change="editor.setCropSide('height', numberOf($event))"
            />
          </div>
        </div>
      </template>

      <template v-else-if="editor.tool === 'rotate'">
        <div class="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            :class="SECONDARY"
            :disabled="!editor.canEdit"
            data-rotate="-1"
            @click="editor.rotate(-1)"
          >
            <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i
            >{{ t("studio:editor.rotate.left") }}
          </button>
          <button
            type="button"
            :class="SECONDARY"
            :disabled="!editor.canEdit"
            data-rotate="1"
            @click="editor.rotate(1)"
          >
            <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>{{ t("studio:editor.rotate.right") }}
          </button>
          <button
            type="button"
            :class="SECONDARY"
            :disabled="!editor.canEdit"
            data-flip="horizontal"
            @click="editor.flip('horizontal')"
          >
            <i class="ph ph-flip-horizontal" aria-hidden="true"></i>{{ t("studio:editor.rotate.mirror") }}
          </button>
          <button
            type="button"
            :class="SECONDARY"
            :disabled="!editor.canEdit"
            data-flip="vertical"
            @click="editor.flip('vertical')"
          >
            <i class="ph ph-flip-vertical" aria-hidden="true"></i>{{ t("studio:editor.rotate.flip") }}
          </button>
        </div>
        <EditorSlider
          id="editor-straighten"
          :label="t('studio:editor.rotate.straighten')"
          :value="editor.straighten"
          :min="-45"
          :max="45"
          :step="0.5"
          :shown="t('studio:editor.rotate.degrees', { value: signed(editor.straighten) })"
          :disabled="!editor.canEdit"
          @update="editor.straighten = $event"
        />
      </template>

      <template v-else-if="editor.tool === 'adjust'">
        <EditorSlider
          v-for="a in ADJUSTMENTS"
          :id="`editor-adjust-${a.key}`"
          :key="a.key"
          :label="t(a.label)"
          :value="editor.adjustments[a.key]"
          :min="-100"
          :max="100"
          :step="1"
          :shown="signed(editor.adjustments[a.key])"
          :disabled="!editor.canEdit"
          @update="setAdjustment(a.key, $event)"
        />
      </template>

      <template v-else-if="editor.tool === 'resize'">
        <div class="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <div>
            <label :class="LABEL" for="editor-resize-width">{{ t("studio:editor.width") }}</label>
            <input
              id="editor-resize-width"
              :class="FIELD"
              type="number"
              min="1"
              :max="editor.size.width"
              :value="editor.resize.width"
              :disabled="!editor.canEdit"
              @change="editor.setResizeSide('width', numberOf($event))"
            />
          </div>
          <button
            type="button"
            class="w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :class="editor.resizeLinked ? 'text-blue-700 bg-blue-50' : 'text-slate-500 hover:bg-slate-100'"
            :title="
              editor.resizeLinked ? t('studio:editor.resize.linked') : t('studio:editor.resize.unlinked')
            "
            :aria-label="t('studio:editor.resize.linked')"
            :aria-pressed="editor.resizeLinked ? 'true' : 'false'"
            :disabled="!editor.canEdit"
            @click="editor.toggleResizeLink()"
          >
            <i class="ph" :class="editor.resizeLinked ? 'ph-link' : 'ph-link-break'" aria-hidden="true"></i>
          </button>
          <div>
            <label :class="LABEL" for="editor-resize-height">{{ t("studio:editor.height") }}</label>
            <input
              id="editor-resize-height"
              :class="FIELD"
              type="number"
              min="1"
              :max="editor.size.height"
              :value="editor.resize.height"
              :disabled="!editor.canEdit"
              @change="editor.setResizeSide('height', numberOf($event))"
            />
          </div>
        </div>
        <div class="flex gap-1.5">
          <button
            v-for="p in PERCENTS"
            :key="p"
            type="button"
            :class="[CHIP, CHIP_OFF]"
            :disabled="!editor.canEdit"
            :data-resize-percent="p"
            @click="editor.setResizePercent(p)"
          >
            {{ t("studio:editor.resize.percent", { value: p }) }}
          </button>
        </div>
      </template>

      <div v-if="editor.changes.length">
        <p class="mb-1.5 text-[12.5px] font-semibold text-slate-500">{{ t("studio:editor.changes") }}</p>
        <ul class="flex flex-col gap-0.5 text-[12.5px] text-slate-600" data-editor-changes>
          <li v-for="(c, i) in editor.changes" :key="i">{{ c }}</li>
        </ul>
      </div>
    </div>
    <div class="shrink-0 flex gap-2 px-4 py-2.5 border-t border-slate-200">
      <button
        type="button"
        :class="SECONDARY"
        :disabled="!editor.pending || !editor.canEdit"
        @click="editor.resetTool()"
      >
        {{ t("studio:editor.reset") }}
      </button>
      <button
        type="button"
        :class="PRIMARY"
        class="ml-auto"
        :disabled="!editor.pending || !editor.canEdit"
        data-editor-apply
        @click="editor.apply()"
      >
        <i class="ph ph-check" aria-hidden="true"></i>{{ t("studio:editor.apply") }}
      </button>
    </div>
  </div>
</template>
