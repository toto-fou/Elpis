<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/editor/AiOptions.vue — AI edit by instruction or by zone: the zone tools, the text and its rewriting by the main model, the number of variants, progress and stop, then the variants to keep or run again. -->
<script setup lang="ts">
import { computed } from "vue";

import { useImageEditor } from "../../../features/studio/editor/domain";
import { ZONE_MODES, hasZone } from "../../../features/studio/editor/zone";
import type { ZoneMode } from "../../../features/studio/editor/zone";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import EditorSlider from "./EditorSlider.vue";

const editor = useImageEditor();
const isZone = computed(() => editor.tool === "zone");
const run = computed(() => editor.ai.run);
/** The run shown here: the one this tool started. */
const mine = computed(() => run.value.phase !== "idle" && run.value.tool === editor.tool);
const text = computed({
  get: () => (isZone.value ? editor.zonePrompt : editor.instruction),
  set: (v: string) => {
    if (isZone.value) editor.zonePrompt = v;
    else editor.instruction = v;
  },
});
const zoneReady = computed(() => hasZone(editor.zone));
const canCreate = computed(
  () =>
    editor.canEdit && !editor.ai.running && text.value.trim() !== "" && (!isZone.value || zoneReady.value),
);

const MODES: Readonly<Record<ZoneMode, { readonly icon: string; readonly label: TextKey }>> = {
  rectangle: { icon: "ph-square", label: "studio:editor.zone.rectangle" },
  lasso: { icon: "ph-lasso", label: "studio:editor.zone.lasso" },
  brush: { icon: "ph-paint-brush", label: "studio:editor.zone.brush" },
  eraser: { icon: "ph-eraser", label: "studio:editor.zone.eraser" },
};

const status = computed(() => {
  const r = run.value;
  if (r.phase === "queued")
    return r.position === null
      ? t("studio:editor.ai.queued")
      : t("studio:editor.ai.queued_position", { position: r.position });
  if (r.phase === "enhancing") return t("studio:editor.ai.enhancing");
  if (r.phase === "running") return t("studio:editor.ai.running");
  return "";
});
/** The instruction the engine got for the picked variant, when the main model rewrote it. */
const used = computed(() =>
  run.value.phase === "done" ? run.value.variants[run.value.selected]?.revised_prompt : undefined,
);
const percent = computed(() => (run.value.phase === "running" ? run.value.percent : null));

const CHIP =
  "h-7 px-2.5 rounded-md text-[12.5px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const CHIP_ON = "bg-blue-50 text-blue-700 font-semibold ring-1 ring-inset ring-blue-200";
const CHIP_OFF = "bg-slate-100 text-slate-700 hover:bg-slate-200";
const LABEL = "block mb-1 text-[12.5px] font-semibold text-slate-600";
const SECONDARY =
  "inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-slate-100 text-[13px] font-medium text-slate-800 hover:bg-slate-200 transition-colors disabled:opacity-45 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const PRIMARY =
  "inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-lg bg-blue-600 text-[13px] font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-45 disabled:pointer-events-none focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
</script>

<template>
  <div class="flex flex-col flex-1 min-h-0" :data-editor-options="editor.tool">
    <div class="px-4 pt-3.5 pb-1">
      <h3 class="text-sm font-semibold text-slate-900">
        {{ isZone ? t("studio:editor.tool.zone") : t("studio:editor.ai.instruction_title") }}
      </h3>
      <p class="mt-1 text-[12.5px] text-slate-500">
        {{ isZone ? t("studio:editor.zone.hint") : t("studio:editor.ai.instruction_hint") }}
      </p>
    </div>
    <div class="flex-1 overflow-y-auto px-4 py-3 flex flex-col gap-3.5">
      <template v-if="isZone">
        <div
          class="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100"
          role="group"
          :aria-label="t('studio:editor.zone.tools')"
        >
          <button
            v-for="m in ZONE_MODES"
            :key="m"
            type="button"
            class="h-7 px-2 rounded-md inline-flex items-center justify-center gap-1.5 text-[12.5px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :class="
              editor.zoneMode === m
                ? 'bg-white text-slate-900 font-semibold shadow-sm'
                : 'text-slate-600 hover:text-slate-800'
            "
            :aria-pressed="editor.zoneMode === m ? 'true' : 'false'"
            :data-zone-mode="m"
            @click="editor.chooseZoneMode(m)"
          >
            <i class="ph" :class="MODES[m].icon" aria-hidden="true"></i>{{ t(MODES[m].label) }}
          </button>
        </div>
        <EditorSlider
          v-if="editor.zoneMode === 'brush' || editor.zoneMode === 'eraser'"
          id="editor-brush-size"
          :label="t('studio:editor.zone.brush_size')"
          :value="editor.brushSize"
          :min="4"
          :max="120"
          :step="1"
          :shown="t('studio:editor.zone.brush_px', { value: editor.brushSize })"
          @update="editor.brushSize = $event"
        />
        <button
          type="button"
          :class="SECONDARY"
          class="self-start"
          :disabled="!editor.zone.length"
          data-zone-clear
          @click="editor.clearZone()"
        >
          <i class="ph ph-selection-all" aria-hidden="true"></i>{{ t("studio:editor.zone.clear") }}
        </button>
      </template>

      <div>
        <label :class="LABEL" for="editor-ai-text">
          {{ isZone ? t("studio:editor.zone.prompt") : t("studio:editor.ai.instruction") }}
        </label>
        <textarea
          id="editor-ai-text"
          v-model="text"
          class="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-[13px] leading-normal text-slate-800 resize-y focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          :rows="isZone ? 2 : 3"
          maxlength="4000"
          :placeholder="
            isZone
              ? t('studio:editor.zone.prompt_placeholder')
              : t('studio:editor.ai.instruction_placeholder')
          "
          data-editor-ai-text
        ></textarea>
        <button
          v-if="editor.canEnhance"
          type="button"
          :class="[CHIP, editor.enhance ? CHIP_ON : CHIP_OFF]"
          class="mt-1.5 inline-flex items-center gap-1.5"
          :aria-pressed="editor.enhance ? 'true' : 'false'"
          :title="t('studio:editor.ai.enhance_title')"
          data-editor-ai-enhance
          @click="editor.enhance = !editor.enhance"
        >
          <i class="ph ph-magic-wand" aria-hidden="true"></i>{{ t("studio:editor.ai.enhance") }}
        </button>
      </div>

      <div v-if="editor.choices.length > 1">
        <span :class="LABEL">{{ t("studio:editor.ai.variants") }}</span>
        <div class="flex gap-1.5" role="group" :aria-label="t('studio:editor.ai.variants')">
          <button
            v-for="n in editor.choices"
            :key="n"
            type="button"
            :class="[CHIP, editor.variantCount === n ? CHIP_ON : CHIP_OFF]"
            :aria-pressed="editor.variantCount === n ? 'true' : 'false'"
            :data-variant-count="n"
            @click="editor.variantCount = n"
          >
            {{ n }}
          </button>
        </div>
      </div>

      <p v-if="isZone && !zoneReady" class="text-[12.5px] text-slate-500" data-zone-needed>
        {{ t("studio:editor.zone.needed") }}
      </p>

      <Transition name="fade" mode="out-in">
        <div
          v-if="mine && editor.ai.running"
          key="busy"
          role="status"
          class="flex flex-col gap-2 px-3 py-2.5 rounded-xl bg-slate-100 text-[13px] text-slate-700"
          data-editor-ai-status
        >
          <div class="flex items-center gap-2">
            <i class="ph ph-circle-notch animate-spin motion-reduce:animate-none" aria-hidden="true"></i>
            <span class="flex-1">{{ status }}</span>
            <span v-if="percent !== null" class="tabular-nums">{{
              t("studio:editor.ai.percent", { value: Math.round(percent) })
            }}</span>
            <button
              type="button"
              :class="SECONDARY"
              class="h-7"
              data-editor-ai-stop
              @click="editor.ai.stop()"
            >
              {{ t("studio:editor.ai.stop") }}
            </button>
          </div>
          <div
            v-if="percent !== null"
            class="h-1 rounded-full bg-slate-200 overflow-hidden"
            aria-hidden="true"
          >
            <div
              class="h-full bg-blue-600 transition-[width] motion-reduce:transition-none"
              :style="{ width: `${percent}%` }"
            ></div>
          </div>
        </div>
        <p
          v-else-if="mine && run.phase === 'failed'"
          key="failed"
          role="alert"
          class="flex items-start gap-2 px-3 py-2.5 rounded-xl bg-red-50 text-[13px] text-red-700"
          data-editor-ai-error
        >
          <i class="ph ph-warning mt-0.5" aria-hidden="true"></i>{{ run.message }}
        </p>
        <div v-else-if="mine && run.phase === 'done'" key="done" data-editor-ai-results>
          <p class="mb-1.5 text-[12.5px] font-semibold text-slate-500">{{ t("studio:editor.ai.results") }}</p>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="(v, i) in run.variants"
              :key="v.id"
              type="button"
              class="aspect-square rounded-lg overflow-hidden bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              :class="run.selected === i ? 'ring-2 ring-blue-500 ring-offset-2' : ''"
              :aria-pressed="run.selected === i ? 'true' : 'false'"
              :aria-label="t('studio:editor.ai.variant', { index: i + 1 })"
              :data-variant="i"
              @click="editor.view.pick(i)"
            >
              <img :src="v.thumb_url" alt="" class="w-full h-full object-cover" loading="lazy" />
            </button>
          </div>
          <p class="mt-1.5 text-[12.5px] text-slate-500">{{ t("studio:editor.ai.pick") }}</p>
          <details v-if="used" class="mt-1.5 text-[12.5px] text-slate-600" data-editor-ai-used>
            <summary class="cursor-pointer">{{ t("studio:editor.ai.used") }}</summary>
            <p class="mt-1 leading-normal">{{ used }}</p>
          </details>
          <p v-else-if="run.sentAsTyped" class="mt-1.5 text-[12.5px] text-amber-700" data-editor-ai-as-typed>
            {{ t("studio:editor.ai.sent_as_typed") }}
          </p>
          <p
            v-if="editor.view.error"
            role="alert"
            class="mt-1.5 text-[12.5px] text-red-700"
            data-variant-error
          >
            {{ editor.view.error }}
          </p>
          <p v-if="editor.ai.keepError" role="alert" class="mt-1.5 text-[12.5px] text-red-700">
            {{ editor.ai.keepError }}
          </p>
        </div>
      </Transition>
    </div>
    <div class="shrink-0 flex gap-2 px-4 py-2.5 border-t border-slate-200">
      <template v-if="mine && run.phase === 'done'">
        <button
          type="button"
          :class="SECONDARY"
          :disabled="!canCreate"
          data-editor-ai-retry
          @click="editor.createVariants()"
        >
          {{ t("studio:editor.ai.retry") }}
        </button>
        <button
          type="button"
          :class="PRIMARY"
          class="ml-auto"
          :disabled="editor.ai.keeping || !editor.canEdit"
          :aria-busy="editor.ai.keeping ? 'true' : 'false'"
          data-editor-ai-keep
          @click="editor.keepVariant()"
        >
          <i
            class="ph"
            :class="
              editor.ai.keeping ? 'ph-circle-notch animate-spin motion-reduce:animate-none' : 'ph-check'
            "
            aria-hidden="true"
          ></i
          >{{ t("studio:editor.ai.keep") }}
        </button>
      </template>
      <button
        v-else
        type="button"
        :class="PRIMARY"
        class="w-full"
        :disabled="!canCreate"
        data-editor-ai-create
        @click="editor.createVariants()"
      >
        <i class="ph ph-sparkle" aria-hidden="true"></i>{{ t("studio:editor.ai.create") }}
      </button>
    </div>
  </div>
</template>
