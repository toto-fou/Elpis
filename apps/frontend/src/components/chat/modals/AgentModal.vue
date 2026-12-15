<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/modals/AgentModal.vue — sub-agent window, wide and centered: name, state, clock, tokens used, Stop; the instruction received, then its report (status, calls, remaining work) and "Returned to the assistant" once finished, finally its timeline in the thread grammar. -->
<script setup lang="ts">
import { restaurerMarqueursTour } from "@elpis/common/marqueurs-tour";
import { computed, inject, nextTick, onUnmounted, reactive, ref, useTemplateRef, watch } from "vue";

import { useModalsDomain } from "../../../features/chat/modals/domain";
import {
  withBackgroundJob,
  agentShortSummary,
  agentTimeline,
  agentTokens,
} from "../../../features/chat/tools/agents";
import {
  taskStatusClass,
  taskVerdictClass,
  fmtTaskCalls,
  fmtTaskDuration,
  runStateLabel,
  reserveLabel,
  taskStatusLabel,
  taskVerdictLabel,
  reserveStatus,
} from "../../../features/chat/tools/task-summary";
import { fmtDuration } from "../../../features/chat/tools/format";
import type { SubAgentRun } from "../../../features/chat/tools/types";
import { THREAD_DOMAIN_KEY, PAGE_DOMAIN_KEY } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import SubAgentDetails from "../tools/SubAgentDetails.vue";
import StepsLine from "../tools/StepsLine.vue";

const m = useModalsDomain();
const thread = inject(THREAD_DOMAIN_KEY, null);

// Run re-read on each message patch: the window follows live.
const page = inject(PAGE_DOMAIN_KEY, null);
// Background agent: its state follows its job once the turn ends.
const run = computed<SubAgentRun | null>(() => {
  const r = m.taskModalRun();
  return r ? withBackgroundJob(r, page?.jobsChat ?? []) : null;
});
const blocks = computed(() => (run.value ? agentTimeline(run.value) : []));
const opened = reactive<Record<string, boolean>>({});
const detail = ref<number | null>(null);
const title = useTemplateRef<HTMLElement>("title");
let returnTo: HTMLElement | null = null;

const now = ref(Date.now());
let timer: ReturnType<typeof globalThis.setInterval> | null = null;
watch(
  () => run.value?.state === "running",
  (live) => {
    if (timer) globalThis.clearInterval(timer);
    timer = live ? globalThis.setInterval(() => (now.value = Date.now()), 1000) : null;
  },
  { immediate: true },
);
onUnmounted(() => {
  if (timer) globalThis.clearInterval(timer);
});

// Opening (or another agent): the window restarts collapsed, focus goes to the title and returns to the clicked row.
watch(
  () => m.taskModal,
  (tm, before) => {
    if (!tm) return;
    for (const k of Object.keys(opened)) delete opened[k];
    detail.value = null;
    if (!before)
      returnTo =
        globalThis.document.activeElement instanceof HTMLElement ? globalThis.document.activeElement : null;
    void nextTick(() => title.value?.focus());
  },
);

const clock = computed(() => {
  const r = run.value;
  if (!r) return "";
  if (r.state === "running")
    return typeof r.startedAt === "number" ? fmtDuration(now.value - r.startedAt) : "";
  return typeof r.duration_ms === "number" && r.duration_ms > 0 ? fmtDuration(r.duration_ms) : "";
});
const state = computed(() => {
  const r = run.value;
  if (!r) return "";
  if (r.state === "running")
    return r.id
      ? r.background
        ? t("chat:modals.agent.running_background")
        : t("chat:modals.agent.running")
      : t("chat:modals.agent.waiting");
  const reserve = reserveStatus(r);
  if (reserve !== null) return reserveLabel(reserve);
  return r.state === "completed" ? t("chat:modals.agent.finished") : runStateLabel(r.state);
});
const tokens = computed(() => (run.value ? agentTokens(run.value) : null));
const tooltip = computed(() => {
  const r = run.value;
  return r ? [agentShortSummary(r), tokens.value?.detail ?? ""].filter(Boolean).join("\n") : "";
});

function close(): void {
  m.closeTaskModal();
  const target = returnTo;
  returnTo = null;
  if (target?.isConnected) target.focus();
}

function stop(): void {
  if (run.value) void thread?.cancelTaskRun(run.value);
}

async function copyRender(): Promise<void> {
  const text = restaurerMarqueursTour(run.value?.result || "");
  if (!text) return;
  try {
    await globalThis.navigator.clipboard.writeText(text);
    thread?.showToast(t("chat:modals.agent.copied"));
  } catch {
    thread?.showToast(t("chat:modals.agent.copy_failed"), "error");
  }
}
</script>

<!-- eslint-disable vue/no-v-html -- HTML produced by the Markdown engine: purified (marked hook) or escaped. -->
<template>
  <Transition name="modal">
    <div
      v-if="run"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('chat:modals.agent.title', { name: run.agent || '' })"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      data-modale-agent
      data-sans-graphiques
      @click.self="close"
      @keydown.esc.stop="close"
    >
      <div
        class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full max-w-4xl overflow-hidden flex flex-col h-[85vh]"
      >
        <div class="px-5 py-4 border-b border-slate-100 flex items-center gap-2.5 shrink-0">
          <i class="ph ph-robot text-[20px] text-slate-500 shrink-0" aria-hidden="true"></i>
          <div class="flex-1 min-w-0">
            <h3 ref="title" tabindex="-1" class="truncate text-sm font-bold text-slate-800 outline-none">
              {{ t("chat:modals.agent.title", { name: run.agent || "" })
              }}<template v-if="run.label"> — {{ run.label }}</template>
            </h3>
            <p
              class="flex items-center gap-1 text-[12px] text-slate-500 tabular-nums truncate"
              :title="tooltip || undefined"
              data-etat-agent
            >
              <i
                v-if="run.state === 'running'"
                class="ph ph-spinner-gap animate-spin text-blue-500"
                aria-hidden="true"
              ></i>
              <i
                v-else-if="run.state === 'completed'"
                class="ph"
                :class="
                  reserveStatus(run) === null
                    ? 'ph-check text-emerald-600'
                    : 'ph-warning-circle text-amber-600'
                "
                aria-hidden="true"
              ></i>
              {{ state }}<template v-if="clock"> · {{ clock }}</template
              ><template v-if="tokens?.usage"> · {{ tokens.usage }}</template>
            </p>
          </div>
          <button
            v-if="run.state === 'running' && !run.cancelRequested"
            type="button"
            class="shrink-0 min-h-7 inline-flex items-center gap-1 px-2.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :title="run.id ? t('chat:modals.agent.stop_title') : t('chat:modals.agent.cancel_title')"
            data-arreter-agent
            @click="stop"
          >
            <i class="ph ph-stop text-[12px]" aria-hidden="true"></i> {{ t("chat:modals.agent.stop") }}
          </button>
          <button
            type="button"
            class="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :aria-label="t('common:actions.close')"
            :title="t('common:actions.close')"
            @click="close"
          >
            <i class="ph ph-x text-lg" aria-hidden="true"></i>
          </button>
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-5 flex flex-col gap-4">
          <section v-if="run.prompt" class="pb-4 border-b border-slate-100" data-consigne-agent>
            <div class="text-xs font-semibold text-slate-500 mb-1.5">
              {{ t("chat:modals.agent.instruction") }}
            </div>
            <div class="markdown-body bg-transparent" v-html="m.renderMarkdown(run.prompt)"></div>
          </section>

          <section v-if="run.harness" class="pb-4 border-b border-slate-100" data-task-harness>
            <div class="flex items-center gap-2 flex-wrap mb-1.5 text-xs">
              <span class="font-semibold text-slate-500">{{ t("chat:modals.agent.summary") }}</span>
              <span class="task-run-badge" :class="taskStatusClass(run.harness.status)">{{
                taskStatusLabel(run.harness.status)
              }}</span>
              <span
                v-if="run.harness.verdict"
                class="task-run-badge"
                :class="taskVerdictClass(run.harness.verdict)"
                data-task-verdict
                >{{ taskVerdictLabel(run.harness.verdict) }}</span
              >
              <span class="font-mono text-slate-500">{{
                t("chat:modals.agent.calls", {
                  n: fmtTaskCalls(run.harness),
                  duration: fmtTaskDuration(run.harness),
                })
              }}</span>
            </div>
            <SubAgentDetails :summary="run.harness" />
          </section>

          <section
            v-if="run.state !== 'running' && run.result"
            class="pb-4 border-b border-slate-100"
            data-rendu-agent
          >
            <div class="flex items-center gap-2 mb-1.5">
              <span class="flex-1 text-xs font-semibold text-slate-500">{{
                t("chat:modals.agent.handed_back")
              }}</span>
              <button
                type="button"
                class="min-h-6 px-2 rounded-md text-xs text-slate-500 hover:text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                @click="copyRender"
              >
                {{ t("common:actions.copy") }}
              </button>
            </div>
            <div class="markdown-body bg-transparent" v-html="m.renderMarkdown(run.result)"></div>
          </section>

          <section class="flex flex-col" data-deroule-agent>
            <div class="text-xs font-semibold text-slate-500 mb-1.5">{{ t("chat:modals.agent.run") }}</div>
            <template v-for="b in blocks" :key="b.key">
              <div
                v-if="b.k === 'texte'"
                class="markdown-body markdown-body--worklog bg-transparent mb-1.5"
                v-html="m.renderMarkdown(b.text)"
              ></div>
              <div
                v-else-if="b.k === 'parent'"
                class="mb-1.5 pl-3 border-l-2 border-blue-200"
                data-message-parent
              >
                <div class="text-xs font-semibold text-slate-500 mb-0.5">
                  {{ t("chat:modals.agent.assistant_message") }}
                </div>
                <div class="markdown-body bg-transparent" v-html="m.renderMarkdown(b.text)"></div>
              </div>
              <StepsLine
                v-else
                :steps="b.steps"
                :open="!!opened[b.key]"
                :detail="detail"
                :now="now"
                :compact-open="false"
                @toggle="opened[b.key] = !opened[b.key]"
                @detail="(f: number) => (detail = detail === f ? null : f)"
              />
            </template>
            <p v-if="!blocks.length" class="text-[12.5px] text-slate-500 py-4 text-center">
              {{
                run.state === "running" ? t("chat:modals.agent.no_step_yet") : t("chat:modals.agent.no_run")
              }}
            </p>
          </section>
        </div>
      </div>
    </div>
  </Transition>
</template>
