<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/GenerationPanel.vue — "Generation" chat panel: window place, sections Output, Thinking, Tools and Advanced, model values as hints, changed settings flagged and resettable. -->
<script setup lang="ts">
import { computed, useId } from "vue";

import { readableName } from "../../features/chat/page/model-menu";
import { useSlidePanel } from "../../features/common/slide-panel";
import { useSettingsDomain } from "../../features/settings/domain";
import { changedKeys, referenceValue } from "../../features/settings/sampling";
import type { NumberKey, OverrideKey, LengthMode } from "../../features/settings/sampling";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import GenerationRow from "./GenerationRow.vue";
import { reducedMotion } from "../../platform/motion";

interface Field {
  key: NumberKey;
  label: TextKey;
  min: number;
  max: number;
  step: number;
  help?: TextKey;
}

const TEMPERATURE: Field = {
  key: "temperature",
  label: "settings:generation.temperature.label",
  min: 0,
  max: 2,
  step: 0.05,
  help: "settings:generation.temperature.help",
};
const LENGTHS: readonly { mode: LengthMode; label: TextKey }[] = [
  { mode: "auto", label: "settings:generation.auto" },
  { mode: "limit", label: "settings:generation.length.limit" },
];
const BUDGET: Field = {
  key: "thinking_budget_tokens",
  label: "settings:generation.thinking_budget.label",
  min: 0,
  max: 131072,
  step: 512,
  help: "settings:generation.thinking_budget.help",
};
const TOOLS: readonly Field[] = [
  {
    key: "max_tool_iterations",
    label: "settings:generation.tool_rounds.label",
    min: 1,
    max: 500,
    step: 1,
    help: "settings:generation.tool_rounds.help",
  },
];
const ADVANCED: readonly Field[] = [
  { key: "top_p", label: "settings:generation.top_p", min: 0, max: 1, step: 0.01 },
  { key: "top_k", label: "settings:generation.top_k", min: 0, max: 1000, step: 1 },
  { key: "min_p", label: "settings:generation.min_p", min: 0, max: 1, step: 0.01 },
  { key: "repeat_penalty", label: "settings:generation.repeat_penalty", min: 0.5, max: 2, step: 0.01 },
];

const settings = useSettingsDomain();
const { hooks } = useSlidePanel(() => settings.showSamplingPanel);
const id = useId();
const d = computed(() => settings.effectiveParamsData);
const modified = computed(() => new Set<OverrideKey>(changedKeys(settings.samplingOverride)));
const counter = computed(() => {
  const n = modified.value.size;
  return n === 0 ? t("settings:generation.model_values") : t("settings:generation.changed", { count: n });
});
const subtitle = computed(() =>
  d.value?.model_id
    ? t("settings:generation.subtitle_model", { model: readableName(d.value.model_id) })
    : t("settings:generation.subtitle"),
);
const lengthNote = computed(() =>
  t(
    settings.lengthMode === "auto"
      ? "settings:generation.length.note_auto"
      : "settings:generation.length.note_limit",
  ),
);

const kilo = (n: number): string =>
  n >= 1000 ? t("settings:generation.kilo", { value: formatNumber(Math.round(n / 1000)) }) : String(n);
const percent = (n: number, total: number): string =>
  `${Math.min(100, Math.max(0, (n * 100) / total)).toFixed(2)}%`;
const gauge = computed(() => {
  const f = settings.windowPlace;
  if (!f) return null;
  const reserved = Math.min(f.total, f.reserve + f.margin);
  return {
    filled: percent(f.used, f.total),
    reserved: percent(f.total - reserved, f.total),
    marker: f.compaction > 0 ? percent(f.compaction, f.total) : null,
    left:
      f.used > 0
        ? t("settings:generation.gauge.used_of", { used: kilo(f.used), total: kilo(f.total) })
        : t("settings:generation.gauge.window", { total: kilo(f.total) }),
    right:
      f.compaction > 0
        ? t("settings:generation.gauge.compaction_at", { value: kilo(f.compaction) })
        : t("settings:generation.gauge.compaction_off"),
    legend: t("settings:generation.gauge.legend", { reserve: kilo(f.reserve), margin: kilo(f.margin) }),
    label: [
      f.used > 0
        ? t("settings:generation.gauge.label_used", { used: kilo(f.used), total: kilo(f.total) })
        : t("settings:generation.gauge.window", { total: kilo(f.total) }),
      ...(f.compaction > 0
        ? [t("settings:generation.gauge.label_compaction", { value: kilo(f.compaction) })]
        : []),
      t("settings:generation.gauge.label_reserved", { value: kilo(reserved) }),
    ].join(t("settings:generation.gauge.separator")),
  };
});
const thinking = computed(
  () => !!d.value && (!!d.value.supports_thinking || (!!d.value.degraded && !!settings.selectedConnector)),
);
const sectionThinking = computed(() => thinking.value || settings.reasoningEffortValues.length > 0);
const efforts = computed<readonly (string | null)[]>(() => [null, ...settings.reasoningEffortValues]);

const numberText = (n: number): string => formatNumber(n, { maximumFractionDigits: 2 });
function reference(c: Field): string {
  const v = referenceValue(d.value, c.key);
  return v === null ? t("settings:generation.auto_lower") : numberText(v);
}
const ignore = (c: NumberKey): string | undefined => settings.ignoreReason(c) ?? undefined;

// Radio group: arrows move the choice and the focus.
function navigateRadio<T>(e: KeyboardEvent, list: readonly T[], current: T, choose: (v: T) => void): void {
  const delta =
    e.key === "ArrowRight" || e.key === "ArrowDown"
      ? 1
      : e.key === "ArrowLeft" || e.key === "ArrowUp"
        ? -1
        : 0;
  if (!delta || !list.length) return;
  e.preventDefault();
  const i = (list.indexOf(current) + delta + list.length) % list.length;
  const next = list[i] as T;
  choose(next);
  (e.currentTarget as HTMLElement | null)?.querySelectorAll<HTMLElement>('[role="radio"]')[i]?.focus();
}
const onEffortKey = (e: KeyboardEvent): void =>
  navigateRadio(e, efforts.value, settings.samplingOverride.reasoning_effort ?? null, (v) =>
    settings.pickReasoningEffort(v),
  );
const onLengthKey = (e: KeyboardEvent): void =>
  navigateRadio(
    e,
    LENGTHS.map((l) => l.mode),
    settings.lengthMode,
    (m) => settings.chooseLengthMode(m),
  );

const FIELD =
  "w-16 h-7 px-1.5 rounded-md border border-slate-200 bg-white text-xs text-right text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500";
const SECTION = "pt-3 pb-1 text-xs font-semibold text-slate-500";
const SEGMENTS = "flex gap-0.5 p-0.5 rounded-lg bg-slate-100";
const SEGMENT = "flex-1 px-1.5 h-6 rounded-md text-xs font-medium transition-colors";
const SEGMENT_ACTIVE = "bg-white text-slate-800 shadow-sm";
const SEGMENT_INACTIVE = "text-slate-600 hover:text-slate-800";
</script>

<template>
  <Transition name="volet" :css="reducedMotion()" v-bind="hooks">
    <div
      v-show="settings.showSamplingPanel"
      class="elpis-slide-panel w-[320px] h-full shrink-0 flex flex-col bg-slate-50 z-20 border-l border-slate-200 rounded-l-[10px] overflow-hidden"
      :inert="settings.showSamplingPanel ? undefined : true"
      data-panneau-generation
    >
      <div class="h-16 flex items-center gap-2.5 px-4 border-b border-slate-200 shrink-0 bg-white">
        <i class="ph ph-sliders-horizontal text-lg text-slate-500" aria-hidden="true"></i>
        <div class="min-w-0 flex-1 flex flex-col leading-tight">
          <h3 class="font-bold text-sm text-slate-800">{{ t("settings:generation.title") }}</h3>
          <span class="text-xs text-slate-500 truncate" :title="d?.model_id ?? undefined" data-portee>{{
            subtitle
          }}</span>
        </div>
        <button
          type="button"
          :aria-label="t('common:actions.close')"
          :title="t('common:actions.close')"
          class="w-7 h-7 flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors"
          @click="settings.showSamplingPanel = false"
        >
          <i class="ph ph-x text-base" aria-hidden="true"></i>
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-4 pb-3 custom-scrollbar">
        <p
          v-if="d?.degraded"
          class="flex items-center gap-1.5 pt-2.5 text-xs text-slate-500"
          :title="
            settings.selectedConnector
              ? t('settings:generation.engine.greyed_ignored')
              : t('settings:generation.engine.load_model')
          "
          data-info-moteur
        >
          <i class="ph ph-info shrink-0" aria-hidden="true"></i>
          <span class="truncate">{{
            settings.selectedConnector
              ? t("settings:generation.engine.values_hidden")
              : t("settings:generation.engine.model_not_loaded")
          }}</span>
        </p>

        <div v-if="settings.effectiveParamsLoading" class="py-10 text-center text-xs text-slate-500">
          <i class="ph ph-spinner-gap animate-spin motion-reduce:animate-none text-xl" aria-hidden="true"></i>
          <div class="mt-2">{{ t("common:states.loading") }}</div>
        </div>

        <template v-else-if="d">
          <section v-if="gauge" :aria-labelledby="`${id}-contexte`" class="pt-3" data-place-fenetre>
            <div class="flex items-baseline justify-between">
              <h4 :id="`${id}-contexte`" class="pb-2 text-xs font-semibold text-slate-500">
                {{ t("settings:generation.context") }}
              </h4>
              <button
                type="button"
                class="text-xs font-medium text-blue-600 hover:text-blue-700 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                :title="t('settings:generation.compaction_title')"
                data-precharge="settings"
                @click="settings.openSettingsTab('compaction')"
              >
                {{ t("settings:generation.adjust") }}
              </button>
            </div>
            <div
              role="img"
              :aria-label="gauge.label"
              class="relative h-2 rounded bg-slate-200 overflow-hidden"
            >
              <div class="absolute inset-y-0 right-0 jauge-hachures" :style="{ left: gauge.reserved }"></div>
              <div class="absolute inset-y-0 left-0 bg-blue-600" :style="{ width: gauge.filled }"></div>
            </div>
            <div class="relative h-2.5" aria-hidden="true">
              <div
                v-if="gauge.marker"
                class="absolute -top-3 w-0.5 h-3.5 -ml-px rounded-sm bg-slate-700"
                :style="{ left: gauge.marker }"
              ></div>
            </div>
            <div class="flex justify-between text-xs text-slate-700">
              <span>{{ gauge.left }}</span>
              <span>{{ gauge.right }}</span>
            </div>
            <p class="mt-1 text-xs text-slate-500">{{ gauge.legend }}</p>
          </section>

          <section :aria-labelledby="`${id}-sortie`">
            <h4 :id="`${id}-sortie`" :class="SECTION">{{ t("settings:generation.output") }}</h4>
            <GenerationRow
              :label="t(TEMPERATURE.label)"
              :label-id="TEMPERATURE.key"
              :label-for="`${id}-${TEMPERATURE.key}`"
              :modified="modified.has(TEMPERATURE.key)"
              :reference="reference(TEMPERATURE)"
              :help="TEMPERATURE.help ? t(TEMPERATURE.help) : undefined"
              @reset="settings.resetKey(TEMPERATURE.key)"
            >
              <input
                :id="`${id}-${TEMPERATURE.key}`"
                v-model.number="settings.samplingOverride.temperature"
                type="number"
                :min="TEMPERATURE.min"
                :max="TEMPERATURE.max"
                :step="TEMPERATURE.step"
                :placeholder="reference(TEMPERATURE)"
                :class="FIELD"
              />
            </GenerationRow>
            <GenerationRow
              :label="t('settings:generation.length.label')"
              label-id="max_tokens"
              :modified="modified.has('max_tokens')"
              :reference="t('settings:generation.auto')"
              below
              :note="lengthNote"
              @reset="settings.chooseLengthMode('auto')"
            >
              <span
                role="radiogroup"
                :aria-label="t('settings:generation.length.label')"
                :class="SEGMENTS"
                @keydown="onLengthKey"
              >
                <button
                  v-for="l in LENGTHS"
                  :key="l.mode"
                  type="button"
                  role="radio"
                  :aria-checked="settings.lengthMode === l.mode ? 'true' : 'false'"
                  :tabindex="settings.lengthMode === l.mode ? 0 : -1"
                  :class="[SEGMENT, settings.lengthMode === l.mode ? SEGMENT_ACTIVE : SEGMENT_INACTIVE]"
                  @click="settings.chooseLengthMode(l.mode)"
                >
                  {{ t(l.label) }}
                </button>
              </span>
              <span v-if="settings.lengthMode === 'limit'" class="flex items-center gap-1.5">
                <label :for="`${id}-max_tokens`" class="text-xs text-slate-700">{{
                  t("settings:generation.length.at_most")
                }}</label>
                <input
                  :id="`${id}-max_tokens`"
                  v-model.number="settings.samplingOverride.max_tokens"
                  type="number"
                  min="1"
                  :max="settings.windowPlace?.total || undefined"
                  step="256"
                  :class="[FIELD, 'w-24']"
                />
                <span class="text-xs text-slate-500">{{ t("settings:generation.length.tokens") }}</span>
              </span>
            </GenerationRow>
          </section>

          <section v-if="sectionThinking" :aria-labelledby="`${id}-reflexion`">
            <h4 :id="`${id}-reflexion`" :class="SECTION">{{ t("settings:generation.thinking") }}</h4>
            <GenerationRow
              v-if="thinking"
              :label="t('settings:generation.thinking')"
              :label-for="`${id}-penser`"
            >
              <span class="relative inline-flex items-center shrink-0">
                <input
                  :id="`${id}-penser`"
                  v-model="settings.thinkingEnabled"
                  type="checkbox"
                  role="switch"
                  class="sr-only peer"
                />
                <span class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
              </span>
            </GenerationRow>
            <GenerationRow
              v-if="settings.reasoningEffortValues.length"
              :label="t('settings:generation.effort')"
              label-id="reasoning_effort"
              :modified="modified.has('reasoning_effort')"
              :reference="t('settings:generation.auto')"
              below
              @reset="settings.resetKey('reasoning_effort')"
            >
              <span
                role="radiogroup"
                :aria-label="t('settings:generation.effort')"
                :class="[SEGMENTS, 'flex-wrap']"
                @keydown="onEffortKey"
              >
                <button
                  v-for="v in efforts"
                  :key="v ?? 'auto'"
                  type="button"
                  role="radio"
                  :aria-checked="
                    (settings.samplingOverride.reasoning_effort ?? null) === v ? 'true' : 'false'
                  "
                  :tabindex="(settings.samplingOverride.reasoning_effort ?? null) === v ? 0 : -1"
                  :title="v ?? undefined"
                  :class="[
                    SEGMENT,
                    (settings.samplingOverride.reasoning_effort ?? null) === v
                      ? SEGMENT_ACTIVE
                      : SEGMENT_INACTIVE,
                  ]"
                  @click="settings.pickReasoningEffort(v)"
                >
                  {{ v ?? t("settings:generation.auto") }}
                </button>
              </span>
            </GenerationRow>
            <GenerationRow
              v-if="thinking"
              :label="t(BUDGET.label)"
              :label-id="BUDGET.key"
              :label-for="`${id}-budget`"
              :modified="modified.has(BUDGET.key)"
              :reference="reference(BUDGET)"
              :ignore="ignore(BUDGET.key)"
              :help="BUDGET.help ? t(BUDGET.help) : undefined"
              @reset="settings.resetKey(BUDGET.key)"
            >
              <input
                :id="`${id}-budget`"
                v-model.number="settings.samplingOverride.thinking_budget_tokens"
                type="number"
                :min="BUDGET.min"
                :max="BUDGET.max"
                :step="BUDGET.step"
                :placeholder="reference(BUDGET)"
                :disabled="!!ignore(BUDGET.key)"
                :class="[FIELD, 'w-20']"
                @change="settings.clampThinkingBudget"
              />
            </GenerationRow>
          </section>

          <section :aria-labelledby="`${id}-outils`">
            <h4 :id="`${id}-outils`" :class="SECTION">{{ t("settings:generation.tools") }}</h4>
            <GenerationRow
              v-for="c in TOOLS"
              :key="c.key"
              :label="t(c.label)"
              :label-id="c.key"
              :label-for="`${id}-${c.key}`"
              :modified="modified.has(c.key)"
              :reference="reference(c)"
              :help="c.help ? t(c.help) : undefined"
              @reset="settings.resetKey(c.key)"
            >
              <input
                :id="`${id}-${c.key}`"
                v-model.number="settings.samplingOverride[c.key]"
                type="number"
                :min="c.min"
                :max="c.max"
                :step="c.step"
                :placeholder="reference(c)"
                :class="FIELD"
              />
            </GenerationRow>
          </section>

          <details class="group" data-avance>
            <summary
              :class="SECTION"
              class="cursor-pointer select-none flex items-center gap-1 hover:text-slate-700 list-none"
            >
              <i
                class="ph ph-caret-right text-xs transition-transform group-open:rotate-90 motion-reduce:transition-none"
                aria-hidden="true"
              ></i>
              {{ t("settings:generation.advanced") }}
            </summary>
            <GenerationRow
              v-for="c in ADVANCED"
              :key="c.key"
              :label="t(c.label)"
              :label-id="c.key"
              :label-for="`${id}-${c.key}`"
              :modified="modified.has(c.key)"
              :reference="reference(c)"
              :ignore="ignore(c.key)"
              :help="c.help ? t(c.help) : undefined"
              @reset="settings.resetKey(c.key)"
            >
              <input
                :id="`${id}-${c.key}`"
                v-model.number="settings.samplingOverride[c.key]"
                type="number"
                :min="c.min"
                :max="c.max"
                :step="c.step"
                :placeholder="reference(c)"
                :disabled="!!ignore(c.key)"
                :class="FIELD"
              />
            </GenerationRow>
          </details>
        </template>

        <div v-else class="py-10 text-center text-xs text-slate-500">
          <i class="ph ph-warning-circle text-xl" aria-hidden="true"></i>
          <div class="mt-2">{{ t("settings:generation.load_failed") }}</div>
        </div>
      </div>

      <div class="px-4 py-2.5 border-t border-slate-200 bg-white flex items-center gap-2 shrink-0">
        <span class="text-xs text-slate-500" data-compteur-modifies>{{ counter }}</span>
        <button
          type="button"
          class="ml-auto px-2 py-1 rounded-md text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed"
          :disabled="modified.size === 0"
          data-retablir-modele
          @click="settings.resetModel()"
        >
          {{ t("settings:generation.reset") }}
        </button>
      </div>
    </div>
  </Transition>
</template>
