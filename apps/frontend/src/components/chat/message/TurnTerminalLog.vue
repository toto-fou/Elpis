<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/TurnTerminalLog.vue — "Log" layout: one terminal-style line per action (text, tool and argument in fixed font, result indented under ⎿, reasoning in a grey line), in arrival order; a click on a tool opens its detail. -->
<script setup lang="ts">
import { compactionSummary, useTurn } from "../../../features/chat/message/turn-display";
import type { MessageEntry } from "../../../features/chat/message/types";
import { fmtDuration } from "../../../features/chat/tools/format";
import { lastLines, resultSummary } from "../../../features/chat/tools/output";
import type { ToolStep } from "../../../features/chat/tools/types";
import { stepLabel } from "../../../features/chat/tools/verbs";
import { t } from "../../../platform/i18n";

import MarkdownContent from "../MarkdownContent.vue";
import StreamText from "../StreamText.vue";
import ToolCard from "../tools/ToolCard.vue";
import LaunchLine from "../tools/LaunchLine.vue";
import MemoryEffect from "./MemoryEffect.vue";
import TaskEffect from "./TaskEffect.vue";

const GLYPH = { thought: "✻", dot: "●" } as const;
const props = defineProps<{ entry: MessageEntry }>();
const {
  thread,
  now,
  blocks,
  detail,
  memoryLines,
  last,
  live,
  viewer,
  viewCapture,
  thinkingOpen,
  toggleThinking,
  toggleDetail,
  agentsOf,
  jobOf,
  openJob,
} = useTurn(() => props.entry);

/** "Verb(object)": the action and its argument, like a command. */
function gesture(s: ToolStep): { verb: string; object: string } {
  const l = stepLabel(s);
  return { verb: l.verb || l.tool, object: l.object };
}
function duration(s: ToolStep): string {
  if (s.status === "running")
    return typeof s.startedAt === "number" ? fmtDuration(now.value - s.startedAt) : "";
  return typeof s.durationMs === "number" ? fmtDuration(s.durationMs) : "";
}
function dot(s: ToolStep): string {
  if (s.status === "running") return "text-blue-500 animate-pulse";
  if (s._is_error) return "text-red-500";
  if (s.status === "stopped") return "text-slate-400";
  return "text-emerald-600";
}
</script>

<template>
  <div v-if="blocks.length || live" class="mb-2 flex flex-col gap-1 elpis-journal" data-fil-journal>
    <template v-for="b in blocks" :key="b.key">
      <div v-if="b.k === 'reflexion'" class="elpis-journal__ligne" data-reflexion>
        <span class="elpis-journal__puce text-slate-400" aria-hidden="true">{{ GLYPH.thought }}</span>
        <div class="min-w-0">
          <button
            type="button"
            class="text-[12px] italic text-slate-400 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
            :aria-expanded="thinkingOpen(b.key) ? 'true' : 'false'"
            @click="toggleThinking(b.key)"
          >
            {{
              b.live
                ? t("chat:message.thinking_live")
                : t("chat:message.thinking") + (b.ms ? " · " + fmtDuration(b.ms) : "")
            }}
          </button>
          <button
            v-if="b.live && last && entry.msg.isStreaming"
            type="button"
            class="ml-2 text-[11px] text-slate-400 hover:text-slate-700"
            @click="thread.respondNow(entry.idx)"
          >
            {{ t("chat:message.answer_now") }}
          </button>
          <StreamText
            v-if="thinkingOpen(b.key)"
            class="mt-0.5 text-[11.5px] text-slate-500 leading-relaxed whitespace-pre-wrap break-words font-mono max-h-52 overflow-y-auto m-0 bg-transparent"
            :text="b.text"
            :stream="b.key === 'r:fin' ? entry.msg._stream?.thinking : null"
          />
        </div>
      </div>

      <div v-else-if="b.k === 'texte'" class="elpis-journal__ligne mt-1">
        <span class="elpis-journal__puce text-slate-700" aria-hidden="true">{{ GLYPH.dot }}</span>
        <MarkdownContent
          class="min-w-0"
          :msg="{ content: b.text }"
          data-texte-tour
          data-sans-graphiques
          @click-markdown="thread.handleMarkdownClick"
        ></MarkdownContent>
      </div>

      <template v-else-if="b.k === 'etapes'">
        <div
          v-for="e in b.steps"
          :key="e.flat"
          class="flex flex-col"
          :data-etape="e.step.callId || undefined"
        >
          <div class="elpis-journal__ligne">
            <span class="elpis-journal__puce" :class="dot(e.step)" aria-hidden="true">{{ GLYPH.dot }}</span>
            <div class="min-w-0 flex items-baseline gap-2">
              <button
                type="button"
                class="min-w-0 truncate text-left font-mono text-[12px] text-slate-800 hover:text-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                :title="e.step.name"
                :aria-expanded="detail === e.flat ? 'true' : 'false'"
                data-geste
                @click="toggleDetail(e.flat)"
              >
                {{ gesture(e.step).verb }}(<b class="font-semibold">{{ gesture(e.step).object }}</b
                >)
              </button>
              <span class="shrink-0 text-[11px] text-slate-400 tabular-nums">{{ duration(e.step) }}</span>
              <button
                v-if="viewer.byStep.has(e.flat)"
                type="button"
                class="shrink-0 text-slate-400 hover:text-blue-600"
                :aria-label="t('chat:message.block.view_step_capture', { number: e.number })"
                :title="t('chat:message.block.view_capture')"
                data-voir-capture
                @click="viewCapture(viewer.byStep.get(e.flat)!)"
              >
                <i class="ph ph-camera text-[13px]" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div
            v-if="e.step.status === 'running'"
            class="elpis-journal__resultat text-slate-500"
            data-sortie-vivante
          >
            <div v-for="(l, li) in lastLines(e.step)" :key="li" class="truncate">{{ l }}</div>
          </div>
          <div
            v-else
            class="elpis-journal__resultat truncate"
            :class="e.step._is_error ? 'text-red-600' : 'text-slate-500'"
            data-resultat
          >
            {{ resultSummary(e.step) }}
          </div>
          <ToolCard
            v-if="detail === e.flat"
            :step="e.step"
            :number="e.number"
            :compact-open="!!entry.msg._compactOpen"
            @close="toggleDetail(e.flat)"
            @compact="(o: boolean) => thread.setMsgUi(entry, { _compactOpen: o })"
          />
        </div>
      </template>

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
        class="elpis-journal__ligne"
        :data-etape="b.step.callId || undefined"
      >
        <span class="elpis-journal__puce text-slate-400" aria-hidden="true">{{ GLYPH.dot }}</span>
        <span class="font-mono text-[12px] text-slate-600"
          >{{ t("chat:message.compaction_short") }} ·
          <span class="text-slate-500">{{ compactionSummary(b.step) }}</span></span
        >
      </div>
    </template>
    <div v-if="live" class="elpis-journal__ligne mt-1">
      <span class="elpis-journal__puce text-slate-700" aria-hidden="true">{{ GLYPH.dot }}</span>
      <MarkdownContent
        class="min-w-0"
        :msg="live"
        data-texte-vivant
        data-sans-graphiques
        @click-markdown="thread.handleMarkdownClick"
      ></MarkdownContent>
    </div>
  </div>
</template>
