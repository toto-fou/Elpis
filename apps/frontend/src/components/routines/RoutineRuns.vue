<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/routines/RoutineRuns.vue — run log of the routine open in the editor: status, trigger, response, files, stop. -->
<script setup lang="ts">
import { useRoutinesDomain } from "../../features/routines/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

const rt = useRoutinesDomain();

const TRIGGER_LABELS = {
  manual: "routines:view.trigger.manual",
  webhook: "routines:view.trigger.webhook",
  chain: "routines:view.trigger.chain",
} as const satisfies Record<string, TextKey>;

/** How a run started: manual, webhook, chain, otherwise scheduled. */
function triggerLabel(trigger: string | null | undefined): string {
  const key = (TRIGGER_LABELS as Record<string, TextKey>)[trigger ?? ""];
  return t(key ?? "routines:view.trigger.schedule");
}
</script>

<!-- eslint-disable vue/no-v-html -- run response as Markdown, rendered by the chat engine (sanitised by DOMPurify). -->
<template>
  <div class="min-w-0" data-routine-runs>
    <div class="flex items-center justify-between mb-2">
      <div class="flex items-center gap-2">
        <h4 class="text-sm font-semibold text-slate-700">{{ t("routines:view.runs") }}</h4>
        <span
          v-if="rt.anyRunActive"
          role="status"
          aria-live="polite"
          class="flex items-center gap-1 text-[10px] font-medium text-blue-600"
        >
          <span class="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse"></span>
          {{ t("routines:view.running_inline") }}
        </span>
        <!-- At most ONE active run per routine (server guard): the header button stops that one without expanding. -->
        <button
          v-if="rt.anyRunActive"
          type="button"
          :disabled="rt.activeRunStopping"
          :title="t('routines:view.stop_active_hint')"
          class="text-[10px] px-2 py-0.5 rounded-md bg-red-50 hover:bg-red-100 text-red-600 transition-colors flex items-center gap-1 disabled:opacity-60 focus:outline-none focus-visible:ring-1 focus-visible:ring-red-400"
          @click="rt.stopActiveRun"
        >
          <i class="ph" :class="rt.activeRunStopping ? 'ph-spinner animate-spin' : 'ph-stop-circle'"></i>
          {{ rt.activeRunStopping ? t("routines:view.stopping_short") : t("routines:view.stop") }}
        </button>
      </div>
      <button
        :title="t('routines:page.refresh')"
        class="text-[11px] text-slate-500 hover:text-slate-700 flex items-center gap-1"
        @click="rt.loadRuns(rt.selectedRoutineId)"
      >
        <i class="ph ph-arrow-clockwise" :class="rt.routineRunsLoading && 'animate-spin'"></i>
        {{ t("routines:page.refresh") }}
      </button>
    </div>
    <div v-if="rt.routineRunsLoading && !rt.routineRuns.length" class="text-center py-6">
      <i class="ph ph-spinner animate-spin text-slate-300 text-xl"></i>
    </div>
    <div
      v-else-if="rt.routineRuns.length === 0"
      class="text-center py-8 border border-dashed border-slate-200 rounded-lg"
    >
      <i class="ph ph-clock-countdown text-slate-300 text-2xl block mb-1"></i>
      <p class="text-xs text-slate-400">{{ t("routines:view.no_runs") }}</p>
      <p class="text-[11px] text-slate-400 mt-0.5">{{ t("routines:view.no_runs_hint") }}</p>
    </div>
    <div v-else class="space-y-1">
      <div
        v-for="run in rt.routineRuns"
        :key="run.id"
        class="rounded-lg border border-slate-100 bg-slate-50/50 overflow-hidden"
      >
        <button
          type="button"
          data-run-row
          :data-run-status="run.status"
          :aria-expanded="rt.expandedRunId === run.id ? 'true' : 'false'"
          class="w-full flex items-center gap-2 text-[11px] px-2 py-1.5 text-left hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-blue-500"
          @click="rt.toggleRunExpand(run.id)"
        >
          <span
            class="px-1.5 py-0.5 rounded font-medium shrink-0 flex items-center gap-1"
            :class="rt.runStatusClass(run.status)"
          >
            <span
              v-if="run.status === 'running' || run.status === 'waiting'"
              class="w-1.5 h-1.5 rounded-full bg-current animate-pulse"
            ></span>
            {{ rt.runStatusLabel(run.status) }}
          </span>
          <!-- AUDIT 2026-08-30 (S10) — former pictograms ▶ ⚡ ⛓ ⏱: rendered as coloured emoji on most platforms -->
          <span class="text-slate-400 shrink-0" :title="triggerLabel(run.trigger)"
            ><i
              class="ph"
              :class="
                { manual: 'ph-play', webhook: 'ph-lightning', chain: 'ph-link' }[run.trigger] || 'ph-clock'
              "
            ></i
          ></span>
          <span class="text-slate-600 shrink-0">{{ rt.fmtRunTime(run.started_at) }}</span>
          <span class="text-slate-400 shrink-0">{{ rt.fmtDuration(run.duration_ms) }}</span>
          <!-- gate on INPUT+OUTPUT: an interrupted run (0 output tk, 30k input) showed no usage -->
          <span
            v-if="run.input_tokens || run.output_tokens"
            class="text-slate-400 shrink-0 hidden sm:inline"
            >{{
              t("routines:view.tokens", { value: (run.input_tokens || 0) + (run.output_tokens || 0) })
            }}</span
          >
          <!-- "this run produced something", visible without expanding -->
          <span
            v-if="rt.runFiles(run).length"
            class="text-slate-400 shrink-0 inline-flex items-center gap-0.5"
            :title="t('routines:view.files_written', { count: rt.runFiles(run).length })"
          >
            <i class="ph ph-file-code" style="font-size: 11px"></i>{{ rt.runFiles(run).length }}
          </span>
          <span
            class="truncate flex-1 min-w-0"
            :class="run.status === 'error' || run.status === 'orphaned' ? 'text-red-500' : 'text-slate-500'"
            >{{ rt.runPreviewText(run) || (run.status === "running" ? "…" : "") }}</span
          >
          <i
            class="ph shrink-0 text-slate-400"
            :class="rt.expandedRunId === run.id ? 'ph-caret-up' : 'ph-caret-down'"
          ></i>
        </button>
        <div
          v-if="rt.expandedRunId === run.id"
          class="px-2.5 pb-2.5 pt-1 border-t border-slate-100 space-y-2"
        >
          <!-- Files produced by the run: one click opens them in the editor -->
          <div v-if="rt.runFiles(run).length" class="flex flex-wrap items-center gap-1 pt-0.5">
            <span class="text-[10px] font-semibold text-slate-500 mr-0.5">{{
              t("routines:view.files_produced")
            }}</span>
            <button
              v-for="f in rt.runFiles(run)"
              :key="f"
              type="button"
              :title="f"
              class="max-w-[15rem] text-[11px] px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700 hover:bg-blue-50 transition-colors flex items-center gap-1 focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500"
              @click.stop="rt.openRunFile(f)"
            >
              <i class="ph ph-file-code text-slate-400 shrink-0" style="font-size: 11px"></i>
              <span class="truncate font-mono">{{ rt.fileBaseName(f) }}</span>
            </button>
          </div>
          <!-- Final response: Markdown, rendered as in the chat (headings/lists/tables/code) -->
          <div v-if="rt.runDetailText(run)" class="relative group/detail">
            <button
              type="button"
              :title="t('routines:view.copy_response')"
              class="absolute top-1 right-1 z-10 w-6 h-6 rounded-md bg-white/90 border border-slate-200 text-slate-400 hover:text-blue-600 hover:border-blue-300 opacity-0 group-hover/detail:opacity-100 focus-visible:opacity-100 transition-opacity flex items-center justify-center"
              @click.stop="rt.copyRunDetail(run)"
            >
              <i class="ph ph-copy" style="font-size: 11px"></i>
            </button>
            <div
              v-if="rt.runIsMarkdown(run)"
              class="markdown-body text-[12px] leading-relaxed max-h-96 overflow-y-auto custom-scrollbar rounded-md px-2.5 py-2 bg-white border border-slate-100"
              v-html="rt.renderMarkdown(rt.runDetailText(run))"
            ></div>
            <!-- skipped = neutral reason, not a red error -->
            <div
              v-else
              class="text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-96 overflow-y-auto custom-scrollbar rounded-md px-2.5 py-2"
              :class="run.status === 'skipped' ? 'bg-slate-50 text-slate-500' : 'bg-red-50 text-red-700'"
            >
              {{ rt.runDetailText(run) }}
            </div>
            <p v-if="rt.runIsTruncated(run)" class="text-[10px] text-slate-400 italic mt-1">
              {{ t("routines:view.truncated") }}
            </p>
          </div>
          <div v-else class="text-[11px] text-slate-400 italic py-1">
            {{
              run.status === "running"
                ? t("routines:view.empty.running")
                : run.status === "skipped"
                  ? t("routines:view.empty.skipped")
                  : run.status === "cancelled"
                    ? t("routines:view.empty.cancelled")
                    : t("routines:view.empty.none")
            }}
          </div>
          <!-- Per-run stop (the expanded run is necessarily visible here: the row itself is a button, no nesting). -->
          <button
            v-if="run.status === 'running' || run.status === 'waiting'"
            type="button"
            :disabled="rt.runStopping(run)"
            class="text-[11px] px-2.5 py-1 rounded-md bg-red-50 hover:bg-red-100 text-red-600 transition-colors flex items-center gap-1.5 disabled:opacity-60 focus:outline-none focus-visible:ring-1 focus-visible:ring-red-400"
            @click.stop="rt.stopRoutineRun(run)"
          >
            <i class="ph" :class="rt.runStopping(run) ? 'ph-spinner animate-spin' : 'ph-stop-circle'"></i>
            {{ rt.runStopping(run) ? t("routines:view.stopping_run") : t("routines:view.stop_run") }}
          </button>
          <div class="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
            <!-- same map as the collapsed row: webhook/chain used to show "Scheduled" -->
            <span>{{ triggerLabel(run.trigger) }}</span>
            <span v-if="run.input_tokens || run.output_tokens">{{
              t("routines:view.tokens_in_out", {
                input: run.input_tokens || 0,
                output: run.output_tokens || 0,
              })
            }}</span>
            <span v-if="run.tool_limit_reached" class="text-amber-600">{{
              t("routines:view.tool_limit")
            }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
