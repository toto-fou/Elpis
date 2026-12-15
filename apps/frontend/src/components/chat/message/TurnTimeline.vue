<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/TurnTimeline.vue — a turn of an assistant message as a chronological list: reasoning, texts in place, steps grouped on a rich line (with their captures, live preview during browsing, chart the reply forgot to cite), sub-agents, background tasks, memory, compaction, then the text being written. -->
<script setup lang="ts">
import { computed } from "vue";

import type { MessageEntry } from "../../../features/chat/message/types";
import { compactionSummary, useTurn } from "../../../features/chat/message/turn-display";
import { t } from "../../../platform/i18n";

import MarkdownContent from "../MarkdownContent.vue";
import ToolCard from "../tools/ToolCard.vue";
import StepsLine from "../tools/StepsLine.vue";
import LaunchLine from "../tools/LaunchLine.vue";
import MemoryEffect from "./MemoryEffect.vue";
import ThinkingLine from "./ThinkingLine.vue";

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
  toggle,
  thinkingOpen,
  toggleThinking,
  toggleDetail,
  agentsOf,
  jobOf,
  openJob,
} = useTurn(() => props.entry);

// A new model call (its reasoning, or its text if it has none) detaches from the previous one; within a call, everything follows.
function newCall(i: number): boolean {
  const b = blocks.value[i];
  const before = blocks.value[i - 1];
  return !!b && !!before && (b.k === "reflexion" || (b.k === "texte" && before.k !== "reflexion"));
}
// What follows the thread (live text, reply): attached to its call's reasoning, detached from a previous call.
const detachedRest = computed(() => {
  const d = blocks.value[blocks.value.length - 1];
  return !!d && d.k !== "reflexion";
});
</script>

<template>
  <div
    v-if="blocks.length || live"
    class="flex flex-col"
    :class="!live && detachedRest ? 'mb-3' : ''"
    data-fil-tour
  >
    <template v-for="(b, i) in blocks" :key="b.key">
      <MarkdownContent
        v-if="b.k === 'texte'"
        class="mb-1"
        :class="newCall(i) ? 'mt-3' : ''"
        :msg="{ content: b.text }"
        data-texte-tour
        data-sans-graphiques
        @click-markdown="thread.handleMarkdownClick"
      ></MarkdownContent>
      <ThinkingLine
        v-else-if="b.k === 'reflexion'"
        :class="newCall(i) ? 'mt-3' : ''"
        :text="b.text"
        :stream="b.key === 'r:fin' ? entry.msg._stream?.thinking : null"
        :ms="b.ms"
        :live="b.live"
        :open="thinkingOpen(b.key)"
        :locked="false"
        :answer="b.live && last && !!entry.msg.isStreaming"
        @toggle="toggleThinking(b.key)"
        @answer="thread.respondNow(entry.idx)"
      />
      <template v-else-if="b.k === 'etapes'">
        <StepsLine
          :steps="b.steps"
          :open="!!openMap[b.key]"
          :detail="detail"
          :now="now"
          :compact-open="!!entry.msg._compactOpen"
          :captures="viewer.byStep"
          @toggle="toggle(b.key)"
          @detail="toggleDetail"
          @compact="(o: boolean) => thread.setMsgUi(entry, { _compactOpen: o })"
          @capture="viewCapture"
        />
        <div v-if="preview && preview.key === b.key" class="pl-6 mb-1.5" data-apercu-direct>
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
            <span
              class="absolute top-1.5 right-1.5 flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/40 text-[10px] text-white/90"
            >
              <span class="relative flex h-1.5 w-1.5 shrink-0">
                <span
                  class="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-300 opacity-75"
                ></span>
                <span class="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-400"></span>
              </span>
              {{ t("chat:message.live") }}
            </span>
            <div
              v-if="preview.pending"
              class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 shadow-lg border border-white/50"
            >
              <i class="ph ph-spinner-gap animate-spin text-blue-500" style="font-size: 10px"></i>
              <span class="text-[10px] font-medium text-slate-700">{{
                t("chat:message.web_captures.capturing")
              }}</span>
            </div>
          </div>
        </div>
      </template>
      <LaunchLine
        v-else-if="b.k === 'agents'"
        class="mb-1"
        :agents="agentsOf(b)"
        @open="(ri: number) => thread.openTaskModal(entry, ri)"
      />
      <div v-else-if="b.k === 'job'" class="mb-1">
        <LaunchLine :step="b.step" :job="jobOf(b)" @open="openJob(b)" />
        <ToolCard
          v-if="detail === b.flat"
          :step="b.step"
          :number="0"
          :compact-open="!!entry.msg._compactOpen"
          @close="toggleDetail(b.flat)"
          @compact="(o: boolean) => thread.setMsgUi(entry, { _compactOpen: o })"
        />
      </div>
      <div v-else-if="b.k === 'memoire' && memoryLines[b.index]" class="elpis-effects mb-1" data-effects>
        <MemoryEffect :line="memoryLines[b.index]!" />
      </div>
      <div v-else-if="b.k === 'compression'" class="mb-1" :data-etape="b.step.callId || undefined">
        <button
          type="button"
          class="w-full flex items-center gap-2 px-1.5 py-1 -mx-1.5 rounded-md text-left text-[13px] text-slate-600 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          :aria-expanded="detail === b.flat ? 'true' : 'false'"
          data-ligne-compression
          @click="toggleDetail(b.flat)"
        >
          <i
            class="ph shrink-0 text-[14px]"
            :class="
              b.step.status === 'running'
                ? 'ph-arrows-in-simple animate-pulse text-blue-500'
                : 'ph-arrows-in-simple text-slate-400'
            "
            aria-hidden="true"
          ></i>
          <span class="flex-1 min-w-0 truncate">{{ t("chat:message.context_compaction") }}</span>
          <span class="shrink-0 text-[12px] text-slate-500 tabular-nums">{{
            compactionSummary(b.step)
          }}</span>
        </button>
        <ToolCard
          v-if="detail === b.flat"
          :step="b.step"
          :number="0"
          :compact-open="!!entry.msg._compactOpen"
          @close="toggleDetail(b.flat)"
          @compact="(o: boolean) => thread.setMsgUi(entry, { _compactOpen: o })"
        />
      </div>
    </template>
    <MarkdownContent
      v-if="live"
      class="mb-1"
      :class="detachedRest ? 'mt-3' : ''"
      :msg="live"
      data-texte-vivant
      data-sans-graphiques
      @click-markdown="thread.handleMarkdownClick"
    ></MarkdownContent>
  </div>
</template>
