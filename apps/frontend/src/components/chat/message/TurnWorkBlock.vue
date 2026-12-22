<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/TurnWorkBlock.vue — "Block" layout: the turn's work under a header line (current step, then summary), open during the turn then collapsed; each call in one sentence, its reasoning behind a brain icon, its tools as pills. -->
<script setup lang="ts">
import { computed } from "vue";

import { turnCalls } from "../../../features/chat/message/calls";
import type { NumberedStep } from "../../../features/chat/message/timeline";
import { compactionSummary, useTurn } from "../../../features/chat/message/turn-display";
import type { MessageEntry } from "../../../features/chat/message/types";
import { fmtDuration } from "../../../features/chat/tools/format";
import { lastLines } from "../../../features/chat/tools/output";
import type { ToolStep } from "../../../features/chat/tools/types";
import { stepLabel } from "../../../features/chat/tools/verbs";
import { t } from "../../../platform/i18n";

import MarkdownContent from "../MarkdownContent.vue";
import ToolCard from "../tools/ToolCard.vue";
import LaunchLine from "../tools/LaunchLine.vue";
import MemoryEffect from "./MemoryEffect.vue";
import TaskEffect from "./TaskEffect.vue";
import ThinkingLine from "./ThinkingLine.vue";
import StreamText from "../StreamText.vue";

const props = defineProps<{ entry: MessageEntry }>();
const {
  thread,
  now,
  blocks,
  openMap,
  detail,
  memoryLines,
  last,
  live,
  viewer,
  preview,
  viewCapture,
  thinkingOpen,
  toggleThinking,
  toggleDetail,
  agentsOf,
  jobOf,
  openJob,
} = useTurn(() => props.entry);

const calls = computed(() => turnCalls(blocks.value));
const steps = computed(() => blocks.value.flatMap((b) => (b.k === "etapes" ? b.steps : [])));
const inProgress = computed(() => !!props.entry.msg.isStreaming && last.value);
// A turn with no text or action (simple reply) keeps only its reasoning, no block.
const withWork = computed(() => calls.value.some((a) => a.text || a.actions.length) || !!live.value);
// Open during the turn, collapsed afterwards; a click reverses it.
const open = computed(() => {
  const o = openMap.value["bloc"];
  return o === undefined ? inProgress.value : !!o;
});
function toggleBlock(): void {
  thread.setMsgUi(props.entry, { _threadOpen: { ...openMap.value, bloc: !open.value } });
}

const liveStep = computed(() => [...steps.value].reverse().find((e) => e.step.status === "running") ?? null);
const failures = computed(() => steps.value.filter((e) => e.step._is_error).length);

function stepText(s: ToolStep): string {
  const l = stepLabel(s);
  return [l.verb ?? l.tool, l.object].filter(Boolean).join(" ");
}
function duration(s: ToolStep): string {
  if (s.status === "running")
    return typeof s.startedAt === "number" ? fmtDuration(now.value - s.startedAt) : "";
  return typeof s.durationMs === "number" ? fmtDuration(s.durationMs) : "";
}

const title = computed(() => {
  const v = liveStep.value;
  if (inProgress.value && v)
    return t("chat:message.block.step", { number: v.number, label: stepText(v.step) });
  if (inProgress.value) return live.value ? t("chat:message.block.writing") : t("chat:message.block.working");
  const parts = [t("chat:message.block.work_steps", { count: steps.value.length })];
  if (failures.value) parts.push(t("chat:message.block.failures", { count: failures.value }));
  return parts.join(" · ");
});
const titleDuration = computed(() => {
  const v = liveStep.value;
  if (inProgress.value && v) return duration(v.step);
  const ms = steps.value.reduce((a, e) => a + (e.step.durationMs ?? 0), 0);
  return ms > 0 ? fmtDuration(ms) : "";
});

function pillClass(s: ToolStep): string {
  if (s.status === "running") return "border-blue-200 bg-blue-50 text-blue-700";
  if (s._is_error) return "border-red-200 bg-red-50 text-red-700";
  return "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300";
}
function pillIcon(s: ToolStep): string {
  if (s.status === "running") return "ph-spinner-gap animate-spin";
  if (s._is_error) return "ph-x";
  if (s.status === "stopped") return "ph-stop-circle text-slate-400";
  return "ph-check text-emerald-600";
}
const stepDetail = (list: readonly NumberedStep[]): NumberedStep | null =>
  list.find((e) => e.flat === detail.value) ?? null;
</script>

<template>
  <template v-if="!withWork">
    <template v-for="a in calls" :key="a.key">
      <ThinkingLine
        v-if="a.thinking"
        :text="a.thinking.text"
        :ms="a.thinking.ms"
        :live="a.thinking.live"
        :open="thinkingOpen(a.thinking.key)"
        :locked="false"
        :answer="a.thinking.live && last && !!entry.msg.isStreaming"
        @toggle="toggleThinking(a.thinking.key)"
        @answer="thread.respondNow(entry.idx)"
      />
    </template>
  </template>
  <div v-else class="mb-3 elpis-bloc-travail" data-fil-bloc>
    <button
      type="button"
      class="w-full flex items-center gap-2 px-1.5 py-1 -mx-1.5 rounded-md text-left text-[13px] text-slate-600 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      :aria-expanded="open ? 'true' : 'false'"
      data-tete-bloc
      @click="toggleBlock"
    >
      <i
        class="ph shrink-0 text-[15px]"
        :class="
          inProgress
            ? 'ph-spinner-gap animate-spin text-blue-500'
            : failures
              ? 'ph-warning-circle text-amber-600'
              : 'ph-check-circle text-emerald-600'
        "
        aria-hidden="true"
      ></i>
      <span class="flex-1 min-w-0 truncate" :aria-live="inProgress ? 'polite' : undefined">{{ title }}</span>
      <span class="shrink-0 text-[12px] text-slate-500 tabular-nums">{{ titleDuration }}</span>
      <i
        class="ph ph-caret-down shrink-0 text-[11px] text-slate-400 transition-transform"
        :class="open ? 'rotate-180' : ''"
        aria-hidden="true"
      ></i>
    </button>

    <div
      v-if="open"
      class="mt-1 ml-1.5 pl-3.5 border-l-2 border-slate-200 flex flex-col gap-2.5"
      data-corps-bloc
    >
      <div v-for="a in calls" :key="a.key" class="flex flex-col gap-1" data-appel>
        <div v-if="a.text" class="flex items-start gap-1.5">
          <button
            v-if="a.thinking"
            type="button"
            class="mt-0.5 shrink-0 rounded p-0.5 text-slate-400 hover:text-blue-600 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            :title="t('chat:message.thinking') + (a.thinking.ms ? ' · ' + fmtDuration(a.thinking.ms) : '')"
            :aria-label="t('chat:message.block.view_thinking')"
            :aria-expanded="thinkingOpen(a.thinking.key) ? 'true' : 'false'"
            data-cerveau
            @click="toggleThinking(a.thinking.key)"
          >
            <i class="ph ph-brain block text-[14px] leading-none" aria-hidden="true"></i>
          </button>
          <MarkdownContent
            class="flex-1 min-w-0"
            :msg="{ content: a.text.text }"
            data-texte-tour
            data-sans-graphiques
            @click-markdown="thread.handleMarkdownClick"
          ></MarkdownContent>
        </div>
        <ThinkingLine
          v-else-if="a.thinking"
          :text="a.thinking.text"
          :stream="a.thinking.key === 'r:fin' ? entry.msg._stream?.thinking : null"
          :ms="a.thinking.ms"
          :live="a.thinking.live"
          :open="thinkingOpen(a.thinking.key)"
          :locked="false"
          :answer="a.thinking.live && last && !!entry.msg.isStreaming"
          @toggle="toggleThinking(a.thinking.key)"
          @answer="thread.respondNow(entry.idx)"
        />
        <StreamText
          v-if="a.text && a.thinking && thinkingOpen(a.thinking.key)"
          class="ml-6 pl-2.5 border-l-2 border-slate-200 text-[11.5px] text-slate-500 leading-relaxed whitespace-pre-wrap break-words font-mono max-h-52 overflow-y-auto m-0 bg-transparent"
          data-pensee
          :text="a.thinking.text"
          :stream="a.thinking.key === 'r:fin' ? entry.msg._stream?.thinking : null"
        />

        <template v-for="b in a.actions" :key="b.key">
          <div v-if="b.k === 'etapes'" class="flex flex-col gap-1" :data-etapes="b.key">
            <div class="flex flex-wrap gap-1.5">
              <template v-for="e in b.steps" :key="e.flat">
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 h-6 px-2 rounded-md border text-[12px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 max-w-full"
                  :class="pillClass(e.step)"
                  :title="e.step.name"
                  :aria-expanded="detail === e.flat ? 'true' : 'false'"
                  data-pastille-etape
                  @click="toggleDetail(e.flat)"
                >
                  <i class="ph shrink-0 text-[13px]" :class="pillIcon(e.step)" aria-hidden="true"></i>
                  <span class="truncate">{{ stepText(e.step) }}</span>
                  <span v-if="e.step.status === 'running'" class="shrink-0 tabular-nums"
                    >· {{ duration(e.step) }}</span
                  >
                </button>
                <button
                  v-if="viewer.byStep.has(e.flat)"
                  type="button"
                  class="inline-flex items-center h-6 px-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-slate-100"
                  :aria-label="t('chat:message.block.view_step_capture', { number: e.number })"
                  :title="t('chat:message.block.view_capture')"
                  data-voir-capture
                  @click="viewCapture(viewer.byStep.get(e.flat)!)"
                >
                  <i class="ph ph-camera text-[13px]" aria-hidden="true"></i>
                </button>
              </template>
            </div>
            <div
              v-for="e in b.steps.filter((x) => x.step.status === 'running' && lastLines(x.step).length)"
              :key="'s' + e.flat"
              class="font-mono text-[11px] leading-relaxed text-slate-500 whitespace-pre overflow-hidden"
              data-sortie-vivante
            >
              <div v-for="(l, li) in lastLines(e.step)" :key="li" class="truncate">{{ l }}</div>
            </div>
            <ToolCard
              v-if="stepDetail(b.steps)"
              :step="stepDetail(b.steps)!.step"
              :number="stepDetail(b.steps)!.number"
              :compact-open="!!entry.msg._compactOpen"
              @close="toggleDetail(detail!)"
              @compact="(o: boolean) => thread.setMsgUi(entry, { _compactOpen: o })"
            />
            <div v-if="preview && preview.key === b.key" data-apercu-direct>
              <div
                class="elpis-on-media elpis-media-canvas relative rounded-xl overflow-hidden ring-1 ring-slate-900/5"
                style="width: 260px; max-width: 100%; aspect-ratio: 16 / 10"
                role="img"
                :aria-label="t('chat:message.live_preview')"
              >
                <img
                  v-if="preview.url"
                  :src="preview.url"
                  alt=""
                  class="absolute inset-0 w-full h-full object-cover object-top"
                />
              </div>
            </div>
          </div>
          <LaunchLine
            v-else-if="b.k === 'agents'"
            class="mb-1"
            :agents="agentsOf(b)"
            @open="(ri: number) => thread.openTaskModal(entry, ri)"
          />
          <LaunchLine v-else-if="b.k === 'job'" :step="b.step" :job="jobOf(b)" @open="openJob(b)" />
          <TaskEffect v-else-if="b.k === 'taches'" :step="b.step" :first="b.first" />
          <div v-else-if="b.k === 'memoire' && memoryLines[b.index]" class="elpis-effects" data-effects>
            <MemoryEffect :line="memoryLines[b.index]!" />
          </div>
          <div
            v-else-if="b.k === 'compression'"
            class="flex items-center gap-1.5 text-[12px] text-slate-500"
            :data-etape="b.step.callId || undefined"
          >
            <i class="ph ph-arrows-in-simple text-[13px]" aria-hidden="true"></i>
            <span>{{ t("chat:message.context_compaction") }} · {{ compactionSummary(b.step) }}</span>
          </div>
        </template>
      </div>
      <MarkdownContent
        v-if="live"
        :msg="live"
        data-texte-vivant
        data-sans-graphiques
        @click-markdown="thread.handleMarkdownClick"
      ></MarkdownContent>
    </div>
  </div>
</template>
