<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/StepsLine.vue — consecutive steps of a turn on one rich line: live ("Step 3 · Run npm test · 18 s" and two output lines), then an expandable numbered summary for the turn; camera button for steps that took a capture. -->
<script setup lang="ts">
import { computed } from "vue";

import type { NumberedStep } from "../../../features/chat/message/timeline";
import { fmtDuration } from "../../../features/chat/tools/format";
import type { ToolStep } from "../../../features/chat/tools/types";
import { lastLines } from "../../../features/chat/tools/output";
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

type Sign = "cours" | "echec" | "arret" | "ok";

function sign(s: ToolStep): Sign {
  if (s.status === "running") return "cours";
  if (s.status === "stopped") return "arret";
  if (s._is_error) return "echec";
  return "ok";
}

const ICONS: Readonly<Record<Sign, string>> = {
  cours: "ph-spinner-gap animate-spin text-blue-500",
  echec: "ph-x-circle text-red-500",
  arret: "ph-stop-circle text-slate-400",
  ok: "ph-check text-emerald-600",
};
const NAMES: Readonly<Record<Sign, TextKey>> = {
  cours: "chat:steps.state.running",
  echec: "chat:steps.state.failed",
  arret: "chat:steps.state.stopped",
  ok: "chat:steps.state.done",
};

const running = computed(() => [...props.steps].reverse().find((e) => e.step.status === "running") ?? null);
const groupSign = computed<Sign>(() => {
  const s = props.steps.map((e) => sign(e.step));
  return s.includes("cours") ? "cours" : s.includes("echec") ? "echec" : s.includes("arret") ? "arret" : "ok";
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

function duration(s: ToolStep): string {
  if (s.status === "running")
    return typeof s.startedAt === "number" ? fmtDuration(props.now - s.startedAt) : "";
  if (typeof s.durationMs !== "number") return s.status === "stopped" ? t("chat:tools.step.stopped") : "";
  return s.status === "stopped"
    ? t("chat:tools.step.stopped_at", { duration: fmtDuration(s.durationMs) })
    : fmtDuration(s.durationMs);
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
              :class="ICONS[sign(e.step)]"
              :aria-label="t(NAMES[sign(e.step)])"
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
          :number="e.number"
          :compact-open="compactOpen"
          @close="emit('detail', e.flat)"
          @compact="(o) => emit('compact', o)"
        />
      </li>
    </ol>
  </div>
</template>
