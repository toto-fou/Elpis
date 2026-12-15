<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/AssistantWork.vue — "Assistant work" container: segment narrations, tools per segment, live narration below. -->
<script setup lang="ts">
import { computed } from "vue";

import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { useChatPreferences } from "../../../features/settings/chat-display";
import { t } from "../../../platform/i18n";

import LiveLabel from "../../common/LiveLabel.vue";
import MarkdownContent from "../MarkdownContent.vue";
import LiveNarration from "../LiveNarration.vue";
import ToolGroup from "../tools/ToolGroup.vue";
import type { MessageEntry } from "../../../features/chat/message/types";
import type { ToolStep } from "../../../features/chat/tools/types";

const props = defineProps<{ entry: MessageEntry }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const pref = useChatPreferences();
const pl = computed(() => thread.pipelineFor(props.entry.msg));

/** Frozen loaded message: the collapsed state of step reasoning is not stored here (as before). */
function onThinkingStep(s: ToolStep, o: boolean): void {
  if (!Object.isFrozen(s)) s.thinkingOpen = o;
}

function isOpen(e: Event): boolean {
  return (e.target as HTMLDetailsElement).open;
}
</script>

<template>
  <template v-if="pl">
    <details
      v-if="pl.show"
      data-pipeline
      :open="!!entry.msg._pipelineOpen"
      class="mb-2 group/pipeline"
      @toggle="thread.setMsgUi(entry, { _pipelineOpen: isOpen($event) })"
    >
      <summary
        class="list-none flex items-center gap-1.5 cursor-pointer select-none w-fit py-0.5 text-slate-400 hover:text-slate-600 transition-colors"
      >
        <i
          class="ph ph-gear text-slate-400/80 shrink-0"
          :class="pl.running ? 'animate-spin' : ''"
          style="font-size: 11px"
        ></i>
        <LiveLabel
          class="text-[12.5px] font-medium text-slate-500 truncate max-w-[420px]"
          :live="pl.running"
          :text="(pl.running && pl.label) || pl.summary || t('chat:message.work.assistant_work')"
        />
        <span v-if="pl.running && pl.label" class="sr-only" role="status" aria-live="polite">{{
          pl.label
        }}</span>
        <span
          v-if="entry.msg.isStreaming && entry.msg.iterBudget && entry.msg.iterBudget.n > 1"
          class="text-[11px] font-normal shrink-0 tabular-nums"
          :class="
            entry.msg.iterBudget.n >= entry.msg.iterBudget.max * 0.8 ? 'text-slate-600' : 'text-slate-400'
          "
          :title="t('chat:message.work.iterations_title')"
          >·
          {{
            t("chat:message.work.step_progress", { n: entry.msg.iterBudget.n, max: entry.msg.iterBudget.max })
          }}</span
        >
        <template v-if="!pl.running">
          <span v-if="pl.nTools > 0" class="text-[11px] text-slate-400 font-normal shrink-0"
            >· {{ t("chat:message.work.tools", { count: pl.nTools }) }}</span
          >
          <span v-if="pl.nComp > 0" class="text-[11px] text-slate-400 font-normal shrink-0"
            >· {{ t("chat:message.work.compactions", { count: pl.nComp }) }}</span
          >
          <span
            v-if="(entry.msg.pruned ?? 0) > 0"
            class="text-[11px] text-slate-400 font-normal shrink-0"
            :title="t('chat:message.work.pruned_title')"
            >· {{ t("chat:message.work.pruned", { count: entry.msg.pruned ?? 0 }) }}</span
          >
        </template>
        <i
          class="ph ph-caret-right text-slate-300 transition-transform group-open/pipeline:rotate-90 shrink-0"
          style="font-size: 9px"
        ></i>
      </summary>
      <div class="mt-1.5 pl-3 border-l-2 border-slate-200 ml-0.5">
        <template v-for="grp in thread.segGroupsFor(entry.msg)" :key="'seg' + grp.gi">
          <MarkdownContent
            v-if="grp.text"
            class="markdown-body--worklog mb-1.5"
            :msg="{ content: grp.text }"
            data-sans-graphiques
            @click-markdown="thread.handleMarkdownClick"
          ></MarkdownContent>

          <ToolGroup
            v-if="grp.disp.length > 0"
            :msg="entry.msg"
            :idx="entry.idx"
            :grp="grp"
            :console-shell="!!thread.settings.live_shell_enabled"
            :hide-thinking="pref.thinking === 'hidden'"
            @ui="thread.setMsgUi(entry, $event)"
            @toggle-step="(f: number, g: number) => thread.toggleToolDetail(entry, f, g)"
            @thinking-step="onThinkingStep"
            @notify="thread.showToast"
          ></ToolGroup>
        </template>
      </div>
    </details>

    <LiveNarration
      v-if="
        (entry.msg._pendingPreContent || entry.msg._pendingToolThinking) &&
        entry.idx === thread.lastAssistantIdx
      "
      :msg="entry.msg"
      @click-markdown="thread.handleMarkdownClick"
    ></LiveNarration>
  </template>
</template>
