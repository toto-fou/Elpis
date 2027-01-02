<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/StepsLine.vue — consecutive steps of a turn on one rich line: live ("Step 3 · Run npm test · 18 s" and two output lines), then an expandable numbered summary for the turn; camera button for steps that took a capture; the instruction given instead of an approval. -->
<script setup lang="ts">
import { computed } from "vue";

import type { NumberedStep } from "../../../features/chat/message/timeline";
import { fmtDuration } from "../../../features/chat/tools/format";
import type { ToolStep } from "../../../features/chat/tools/types";
import { asObject, lastLines } from "../../../features/chat/tools/output";
import { stepInFront, stepSign, stepTime } from "../../../features/chat/tools/step-sign";
import type { StepSign } from "../../../features/chat/tools/step-sign";
import { stepLabel } from "../../../features/chat/tools/verbs";
import { t } from "../../../platform/i18n";
import type { TextKey } from "../../../platform/i18n";
import ToolCard from "./ToolCard.vue";

const props = defineProps<{
  steps: readonly NumberedStep[];
  open: boolean;
  detail: number | null;
  now: number;
  compactOpen: boolean;
  /** Step (`flat`) → rank of its capture in the viewer. */
  captures?: ReadonlyMap<number, number>;
}>();
const emit = defineEmits<{
  toggle: [];
  detail: [flat: number];
  compact: [open: boolean];
  capture: [index: number];
}>();

const ICONS: Readonly<Record<StepSign, string>> = {
  pending: "ph-shield-warning text-amber-500",
  running: "ph-spinner-gap animate-spin text-blue-500",
  failed: "ph-x-circle text-red-500",
  stopped: "ph-stop-circle text-slate-400",
  done: "ph-check text-emerald-600",
};
const NAMES: Readonly<Record<StepSign, TextKey>> = {
  pending: "chat:approval.state.pending",
  running: "chat:steps.state.running",
  failed: "chat:steps.state.failed",
  stopped: "chat:steps.state.stopped",
  done: "chat:steps.state.done",
};

const running = computed(() => stepInFront(props.steps));
const groupSign = computed<StepSign>(() => {
  const s = props.steps.map((e) => stepSign(e.step));
  return (["pending", "running", "failed", "stopped"] as const).find((x) => s.includes(x)) ?? "done";
});
const ids = computed(() =>
  props.steps
    .map((e) => e.step.callId)
    .filter(Boolean)
    .join(" "),
);
const main = computed(() => running.value ?? props.steps[props.steps.length - 1] ?? null);
const ranks = computed(() =>
  props.steps.flatMap((e) => {
    const r = props.captures?.get(e.flat);
    return r === undefined ? [] : [{ number: e.number, index: r }];
  }),
);

/** Start (verb, or third-party tool name in fixed font) followed by a space, then the object. */
function head(s: ToolStep): { start: string; mono: boolean; object: string } {
  const l = stepLabel(s);
  const start = l.verb ?? l.tool;
  return { start: start && l.object ? start + " " : start, mono: l.verb === null, object: l.object };
}

/** Errors of a call refused by the user, by a rule, or because nobody could answer. */
const REFUSALS: ReadonlySet<unknown> = new Set(["denied_by_user", "denied_by_settings", "approval_required"]);

function duration(s: ToolStep): string {
  const denied = s.denied || (s._is_error && REFUSALS.has(asObject(s.result)?.["error"]));
  if (denied) return t("chat:approval.denied");
  const time = stepTime(s, props.now);
  if (s.status !== "stopped") return time;
  return time ? t("chat:tools.step.stopped_at", { duration: time }) : t("chat:tools.step.stopped");
}

const total = computed(() => {
  if (props.steps.length === 1) return main.value ? duration(main.value.step) : "";
  const ms = props.steps.reduce((a, e) => a + (e.step.durationMs ?? 0), 0);
  return ms > 0 ? fmtDuration(ms) : "";
});
const objects = computed(() => {
  const seen = [...new Set(props.steps.map((e) => stepLabel(e.step).object).filter(Boolean))];
  return seen.slice(0, 3).join(", ") + (seen.length > 3 ? "…" : "");
});

/** What the user asked for instead of an action refused, or of a connection of its command. */
const instructions = computed(() =>
  props.steps.flatMap(({ step }) => {
    // A result can be long: it is parsed only when it holds one.
    const r =
      typeof step.result === "string" && step.result.includes(`"instruction"`) ? asObject(step.result) : null;
    const given =
      r?.["error"] === "denied_by_user" || Array.isArray(r?.["network"]) ? r["instruction"] : null;
    return typeof given === "string" ? [given] : [];
  }),
);

/** Last two output lines of the running step (console, log or progress). */
const output = computed(() => (running.value ? lastLines(running.value.step) : []));
</script>

<template>
  <div class="mb-1" :data-etape="main?.step.callId || undefined" :data-etapes="ids || undefined">
    <div class="flex items-center gap-0.5 -mx-1.5">
      <button
        type="button"
        class="flex-1 min-w-0 flex items-center gap-2 px-1.5 py-1 rounded-md text-left text-[13px] text-slate-700 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        :aria-expanded="open ? 'true' : 'false'"
        :title="steps.map((e) => e.step.name).join(', ')"
        data-ligne-etapes
        @click="emit('toggle')"
      >
        <i class="ph shrink-0 text-[14px]" :class="ICONS[groupSign]" :aria-label="t(NAMES[groupSign])"></i>
        <span v-if="running" class="flex-1 min-w-0 truncate" aria-live="polite"
          >{{ t("chat:tools.steps.step_prefix", { number: running.number }) + " "
          }}<span :class="head(running.step).mono ? 'font-mono' : ''">{{ head(running.step).start }}</span
          ><b class="font-semibold">{{ head(running.step).object }}</b></span
        >
        <span v-else-if="steps.length === 1 && main" class="flex-1 min-w-0 truncate"
          ><span :class="head(main.step).mono ? 'font-mono' : ''">{{ head(main.step).start }}</span
          ><b class="font-semibold">{{ head(main.step).object }}</b></span
        >
        <span v-else class="flex-1 min-w-0 truncate"
          >{{ t("chat:tools.steps.count", { count: steps.length })
          }}<template v-if="objects"> · {{ objects }}</template></span
        >
        <span class="shrink-0 text-[12px] text-slate-500 tabular-nums">{{
          running ? duration(running.step) : total
        }}</span>
        <i
          class="ph ph-caret-down shrink-0 text-[11px] text-slate-400 transition-transform"
          :class="open ? 'rotate-180' : ''"
          aria-hidden="true"
        ></i>
      </button>
      <button
        v-if="!running && ranks.length"
        type="button"
        class="shrink-0 flex items-center gap-1 rounded-md p-1 text-[11.5px] text-slate-400 hover:text-blue-600 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        :title="ranks.length > 1 ? t('chat:tools.steps.view_captures') : t('chat:message.block.view_capture')"
        :aria-label="
          ranks.length > 1
            ? t('chat:tools.steps.view_n_captures', { count: ranks.length })
            : t('chat:message.block.view_step_capture', { number: ranks[0]!.number })
        "
        data-voir-capture
        @click="emit('capture', ranks[0]!.index)"
      >
        <i class="ph ph-camera text-[14px]" aria-hidden="true"></i
        ><span v-if="ranks.length > 1" class="tabular-nums">{{ ranks.length }}</span>
      </button>
    </div>
    <div
      v-if="running && output.length"
      class="pl-6 font-mono text-[11px] leading-relaxed text-slate-500 whitespace-pre overflow-hidden"
      data-sortie-vivante
    >
      <div v-for="(l, li) in output" :key="li" class="truncate">{{ l }}</div>
    </div>
    <div
      v-for="(text, i) in instructions"
      :key="i"
      class="pl-6 text-[12.5px] text-slate-500 break-words"
      data-instruction
    >
      {{ t("chat:approval.instruction.given", { text }) }}
    </div>
    <ol v-if="open" :start="steps[0]?.number" class="mt-0.5 mb-1 pl-6 flex flex-col gap-0.5 list-none">
      <li v-for="e in steps" :key="e.flat" :data-etape="e.step.callId || undefined">
        <div class="flex items-center gap-0.5 -mx-1.5">
          <button
            type="button"
            class="flex-1 min-w-0 flex items-center gap-2 px-1.5 py-0.5 rounded-md text-left text-[12.5px] text-slate-600 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :aria-expanded="detail === e.flat ? 'true' : 'false'"
            :title="e.step.name"
            @click="emit('detail', e.flat)"
          >
            <span class="w-5 shrink-0 text-right text-[11.5px] text-slate-500 tabular-nums"
              >{{ e.number }}.</span
            >
            <i
              class="ph shrink-0 text-[13px]"
              :class="ICONS[stepSign(e.step)]"
              :aria-label="t(NAMES[stepSign(e.step)])"
            ></i>
            <span class="flex-1 min-w-0 truncate"
              ><span :class="head(e.step).mono ? 'font-mono' : ''">{{ head(e.step).start }}</span
              >{{ head(e.step).object }}</span
            >
            <span class="shrink-0 text-[11.5px] text-slate-500 tabular-nums">{{ duration(e.step) }}</span>
          </button>
          <button
            v-if="captures?.has(e.flat)"
            type="button"
            class="shrink-0 rounded-md p-1 text-slate-400 hover:text-blue-600 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :title="t('chat:message.block.view_capture')"
            :aria-label="t('chat:message.block.view_step_capture', { number: e.number })"
            data-voir-capture
            @click="emit('capture', captures.get(e.flat)!)"
          >
            <i class="ph ph-camera text-[13px]" aria-hidden="true"></i>
          </button>
        </div>
        <ToolCard
          v-if="detail === e.flat"
          :step="e.step"
          :compact-open="compactOpen"
          @close="emit('detail', e.flat)"
          @compact="(o) => emit('compact', o)"
        />
      </li>
    </ol>
  </div>
</template>
