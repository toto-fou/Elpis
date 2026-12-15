<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/MessageBody.vue — body of a thread message: the work per chosen layout (classic, block, timeline, log), status, content and attachments, changed files, interruption, footer (or the wait for a wake-up, `pending`), incidents. -->
<script setup lang="ts">
import { computed } from "vue";

import type { ResumeJob } from "@elpis/contracts";

import { turnTexts } from "../../../features/chat/message/timeline";
import { uncitedCharts } from "../../../features/chat/message/turn-charts";
import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { useChatPreferences } from "../../../features/settings/chat-display";
import { t } from "../../../platform/i18n";

import TurnWorkBlock from "./TurnWorkBlock.vue";
import TurnTerminalLog from "./TurnTerminalLog.vue";
import TurnTimeline from "./TurnTimeline.vue";
import ThinkingBlock from "./ThinkingBlock.vue";
import AssistantWork from "./AssistantWork.vue";
import LiveLabel from "../../common/LiveLabel.vue";
import MarkdownContent from "../MarkdownContent.vue";
import LaunchLine from "../tools/LaunchLine.vue";
import WebCaptures from "./WebCaptures.vue";
import MessageEffects from "./MessageEffects.vue";
import ChangedFiles from "./ChangedFiles.vue";
import ImageGrid from "../../images/ImageGrid.vue";
import ImageTile from "../../images/ImageTile.vue";
import JobWaitLine from "./JobWaitLine.vue";
import InterruptionLine from "./InterruptionLine.vue";
import MessageFooter from "./MessageFooter.vue";

import type { MessageEntry, AttachedFile } from "../../../features/chat/message/types";

const props = withDefaults(
  defineProps<{ entry: MessageEntry; footer?: boolean; text?: string; pending?: readonly ResumeJob[] }>(),
  { footer: true, text: undefined, pending: () => [] },
);
const thread = useDomain(THREAD_DOMAIN_KEY);
const pref = useChatPreferences();
const launchedAgents = computed(() =>
  (props.entry.msg.taskRuns ?? []).map((run, ri) => ({ run, ri, callId: run.callId ?? null })),
);
// Classic layout: the first display (reasoning on top, work collapsed, captures in a carousel).
const classic = computed(() => pref.workflow === "classic");
const LAYOUTS = {
  timeline: TurnTimeline,
  work_block: TurnWorkBlock,
  terminal: TurnTerminalLog,
} as const;
const layout = computed(() => (pref.workflow === "classic" ? null : LAYOUTS[pref.workflow]));
const emit = defineEmits<{ "zoom-image": [url: string] }>();

// Charts of the turn that the reply does not cite: drawn after it, the only place a chart is rendered.
const chartsEnd = computed(() =>
  props.entry.msg.role === "assistant" ? uncitedCharts(props.entry.msg).join("\n\n") : "",
);

const phase = computed(() =>
  props.entry.msg.isStreaming && props.entry.idx === thread.lastAssistantIdx && !thread.compressionStatus
    ? thread.statusPhase(props.entry.msg)
    : null,
);

// Thread layouts: the phase is shown only if no visible step or reasoning already shows it.
const phaseInline = computed(() => {
  const p = phase.value;
  if (!p) return null;
  const live = (props.entry.msg.toolSteps ?? []).some((s) => s.status === "running");
  if (p.kind === "tool" && live) return null;
  return p.kind === "think" && props.entry.msg.thinking && pref.thinking !== "hidden" ? null : p;
});
// Copy: the turn's texts in order (thread layouts), else the reply (or the grouped bubble).
const copyText = computed(() =>
  props.text !== undefined || classic.value || !props.entry.msg.segTexts?.length
    ? props.text
    : turnTexts(props.entry.msg),
);

function fileKey(f: string | AttachedFile, i: number): string {
  return ((typeof f === "string" ? "" : f.name) || "file") + ":" + i;
}

function hideButton(e: Event): void {
  const b = (e.target as Element).closest("button");
  if (b) b.hidden = true;
}
</script>

<template>
  <template v-if="classic">
    <ThinkingBlock :entry="entry" />

    <AssistantWork :entry="entry" />

    <WebCaptures :entry="entry" />

    <LaunchLine
      v-if="launchedAgents.length"
      class="mb-2"
      :agents="launchedAgents"
      @open="thread.openTaskModal(entry, $event)"
    />

    <MessageEffects :entry="entry" />
  </template>
  <component :is="layout" v-else-if="layout" :entry="entry" />

  <template v-if="phase && classic">
    <div
      v-if="phase && !(phase.kind === 'tool' && thread.pipelineFor(entry.msg).show)"
      role="status"
      aria-live="polite"
      class="flex items-center gap-2 mb-2 select-none"
    >
      <LiveLabel
        class="text-[12.5px] font-medium truncate"
        :text="phase.label"
        :aria-hidden="phase.spoken ? 'true' : undefined"
      />
      <span v-if="phase.spoken" class="sr-only">{{ phase.spoken }}</span>
    </div>
  </template>

  <div>
    <div v-if="entry.msg.images && entry.msg.images.length > 0" class="mb-2.5">
      <div class="flex flex-wrap gap-2">
        <img
          v-for="(img, ii) in entry.msg.images"
          :key="img.dataUrl || 'img' + ii"
          :src="img.dataUrl"
          :alt="img.name"
          class="max-h-64 max-w-xs rounded-xl object-cover border border-slate-200 shadow-sm cursor-zoom-in hover:opacity-90 transition-opacity"
          @click="emit('zoom-image', img.dataUrl)"
        />
      </div>
    </div>
    <div v-if="entry.msg.files && entry.msg.files.length > 0" class="mb-2.5">
      <div class="flex flex-wrap gap-2">
        <template v-for="(f, fi) in entry.msg.files.slice(0, 6)" :key="fileKey(f, fi)">
          <div
            class="file-chip w-20 h-24 bg-white border border-slate-200 shadow-sm overflow-hidden hover:border-slate-300 transition-colors flex flex-col"
          >
            <div class="flex-1 flex items-center justify-center pt-3">
              <i class="ph ph-file-text text-slate-400 text-2xl"></i>
            </div>
            <div class="px-2 pt-1.5">
              <span
                class="block text-[10px] font-medium text-slate-800 leading-tight truncate text-center"
                :title="typeof f === 'string' ? f : f.name"
                >{{ (typeof f === "string" ? f : f.name).replace(/\.[^.]+$/, "") }}</span
              >
            </div>
            <div class="flex items-center justify-between px-2 pb-1.5 pt-1">
              <span class="text-[10px] font-medium uppercase text-slate-500">{{
                (typeof f === "string" ? f : f.name).split(".").pop()
              }}</span>
              <span
                v-if="typeof f === 'object' && f.lines && f.lines <= 10000"
                class="text-[9px] text-slate-400 font-mono"
                >{{ t("chat:message.body.lines_short", { n: f.lines }) }}</span
              >
            </div>
          </div>
        </template>
        <div
          v-if="entry.msg.files.length > 6"
          class="w-20 h-24 bg-white border border-slate-200 rounded-md shadow-sm flex items-center justify-center"
        >
          <span class="text-xs font-bold text-slate-400">+{{ entry.msg.files.length - 6 }}</span>
        </div>
      </div>
    </div>
    <template v-if="entry.msg.role === 'assistant' && thread.isImageMessage(entry.msg)">
      <image-grid
        v-if="entry.msg.generated_images && entry.msg.generated_images.length"
        :items="entry.msg.generated_images"
        :prompt="thread.imagePromptFor(entry.idx)"
        :revised="entry.msg.revised_prompt || ''"
        :meta="entry.msg.image_meta || null"
        :reveal="entry.idx === thread.lastAssistantIdx"
        :variants="!thread.isStreaming"
        @variants="thread.imageVariants(entry.idx)"
      ></image-grid>
      <image-tile
        v-else-if="entry.msg.isStreaming"
        :progress="entry.msg._imageProgress"
        :stoppable="entry.idx === thread.lastAssistantIdx"
        @stop="thread.stopGeneration()"
      ></image-tile>
      <image-tile
        v-else-if="entry.msg.image_error"
        :error="entry.msg.image_error"
        :live="!!entry.msg._imageErrorLive"
        :dims="thread.imageReqDims(thread.imageRequestFor(entry.idx))"
        @retry="thread.retryGeneration(entry.idx)"
      ></image-tile>
      <MarkdownContent
        v-else
        :msg="{ content: entry.msg.content || '' }"
        @click-markdown="thread.handleMarkdownClick"
      ></MarkdownContent>
    </template>
    <MarkdownContent
      v-else
      :msg="entry.msg"
      :search="thread.messageSearchQ && thread.messageSearchActive ? thread.messageSearchQ : ''"
      @click-markdown="thread.handleMarkdownClick"
    ></MarkdownContent>
    <MarkdownContent v-if="chartsEnd" :msg="{ content: chartsEnd }" data-graphiques-fin></MarkdownContent>
    <div
      v-if="entry.msg.role === 'user' && entry.msg.image_request"
      class="elpis-img-reqline"
      data-image-request
    >
      <button
        v-if="entry.msg.image_request.ref_image_id"
        type="button"
        class="elpis-img-reqline__ref"
        :title="t('chat:message.body.edited_image')"
        :aria-label="t('chat:message.body.view_edited_image')"
        @click="
          thread.openImageViewer(
            [
              {
                id: entry.msg.image_request.ref_image_id,
                url: '/api/images/' + entry.msg.image_request.ref_image_id,
              },
            ],
            0,
            {},
          )
        "
      >
        <img
          :src="'/api/images/' + entry.msg.image_request.ref_image_id + '?thumb=1'"
          alt=""
          @error="hideButton"
        />
      </button>
      <i class="ph ph-image" aria-hidden="true"></i>
      <span>{{ thread.imageRequestLabel(entry.msg.image_request) }}</span>
    </div>
    <div v-if="entry.msg.role === 'assistant' && entry.msg._toolImageProgress" class="mt-3">
      <image-tile
        :progress="entry.msg._toolImageProgress"
        :stoppable="entry.idx === thread.lastAssistantIdx"
        @stop="thread.stopGeneration()"
      ></image-tile>
    </div>
    <div
      v-if="entry.msg.role === 'assistant' && entry.msg.tool_images && entry.msg.tool_images.length"
      class="mt-3"
    >
      <image-grid
        tool
        :items="entry.msg.tool_images"
        :reveal="entry.idx === thread.lastAssistantIdx"
      ></image-grid>
    </div>
  </div>

  <template v-if="!classic">
    <div
      v-if="phaseInline"
      role="status"
      aria-live="polite"
      class="flex items-center gap-2 my-1 select-none"
      data-phase
    >
      <LiveLabel
        class="text-[12.5px] font-medium truncate"
        :text="phaseInline.label"
        :aria-hidden="phaseInline.spoken ? 'true' : undefined"
      />
      <span v-if="phaseInline.spoken" class="sr-only">{{ phaseInline.spoken }}</span>
    </div>
  </template>

  <ChangedFiles :entry="entry" />

  <JobWaitLine v-if="footer && pending.length" :jobs="pending" />
  <MessageFooter v-else-if="footer" :entry="entry" :text="copyText" />

  <div
    v-if="entry.msg._journalTruncated && entry.msg.isStreaming"
    role="status"
    class="mt-2 flex items-start gap-1.5 text-[11.5px] text-slate-500"
    :title="t('chat:message.body.journal_full_title')"
  >
    <i class="ph ph-info text-[13px] text-slate-400 shrink-0 mt-px" aria-hidden="true"></i>
    <span class="min-w-0">{{ t("chat:message.body.journal_full") }}</span>
  </div>

  <InterruptionLine v-if="entry.msg.isError" :entry="entry" />

  <div
    v-if="
      !entry.msg.isError &&
      entry.msg.isTruncated &&
      entry.idx === thread.lastAssistantIdx &&
      !thread.isStreaming
    "
    class="mt-3"
  >
    <div
      v-if="entry.msg.toolLoopTruncated"
      role="status"
      class="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
    >
      <i class="ph ph-stack text-base text-slate-400 shrink-0" aria-hidden="true"></i>
      <span class="text-xs text-slate-600 font-medium flex-1 min-w-0"
        >{{ thread.toolLimitLabel(entry.msg.toolLoopStats)
        }}<span
          v-if="entry.msg.toolLoopStats && entry.msg.toolLoopStats.max_iterations"
          class="text-slate-500"
          :title="t('chat:message.body.rounds_title')"
        >
          ·
          {{
            t("chat:message.body.rounds", {
              done: entry.msg.toolLoopStats.iterations,
              max: entry.msg.toolLoopStats.max_iterations,
            })
          }}</span
        ><span
          v-if="entry.msg.toolLoopStats && entry.msg.toolLoopStats.tool_calls_done"
          class="text-slate-500"
          :title="t('chat:message.body.tool_calls_title')"
        >
          · {{ t("chat:message.body.tool_calls", { count: entry.msg.toolLoopStats.tool_calls_done }) }}</span
        ></span
      >
      <button
        :title="t('chat:message.body.resume_tools_title')"
        :aria-label="t('chat:message.body.resume_tools_label')"
        class="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
        @click="thread.continueGeneration()"
      >
        <i class="ph ph-arrow-right text-sm" aria-hidden="true"></i>
        {{ t("chat:message.body.resume") }}
      </button>
    </div>
    <div
      v-else
      role="status"
      class="flex items-center gap-2.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
    >
      <i class="ph ph-dots-three-outline text-base text-slate-400 shrink-0" aria-hidden="true"></i>
      <span class="text-xs text-slate-600 font-medium flex-1 min-w-0">{{
        entry.msg.thinkingTruncated && !entry.msg.content
          ? t("chat:message.thinking_interrupted")
          : t("chat:message.body.answer_interrupted")
      }}</span>
      <button
        :title="
          entry.msg.thinkingTruncated && !entry.msg.content
            ? t('chat:message.body.continue_thinking_title')
            : t('chat:message.body.continue_answer_title')
        "
        :aria-label="t('chat:message.body.continue_label')"
        class="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
        @click="thread.continueGeneration()"
      >
        <i class="ph ph-arrow-right text-sm" aria-hidden="true"></i>
        {{ t("chat:message.body.continue") }}
      </button>
    </div>
  </div>
</template>
