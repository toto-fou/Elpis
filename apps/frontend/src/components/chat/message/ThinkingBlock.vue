<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/ThinkingBlock.vue — reasoning block at the top of a message (classic layout): collapsed or expanded per Settings, absent when hidden, "Answer now" while streaming; the live text follows the message carrier. -->
<script setup lang="ts">
import { computed } from "vue";

import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { useChatPreferences } from "../../../features/settings/chat-display";
import { t } from "../../../platform/i18n";

import { followThinkingOpen } from "../../../utils/dom";
import type { MessageEntry } from "../../../features/chat/message/types";

import StreamText from "../StreamText.vue";

const props = defineProps<{ entry: MessageEntry }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const pref = useChatPreferences();
// Expanded by default: only an explicit collapse closes it; collapsed: only an explicit open opens it.
const isOpen = computed(() =>
  pref.thinking === "expanded" ? !props.entry.msg._thinkingReplie : !!props.entry.msg.thinkingOpen,
);

function toggle(e: Event): void {
  const el = e.target as HTMLDetailsElement;
  if (el.open === isOpen.value) return;
  thread.setMsgUi(
    props.entry,
    pref.thinking === "expanded" ? { _thinkingReplie: !el.open } : { thinkingOpen: el.open },
  );
  followThinkingOpen(el);
}
</script>

<template>
  <div v-if="entry.msg.thinking && pref.thinking !== 'hidden'" class="mb-2">
    <details data-think :open="isOpen" class="group/think" @toggle="toggle">
      <summary
        class="list-none flex items-center gap-1.5 select-none w-fit py-0.5 text-slate-400 transition-colors cursor-pointer hover:text-slate-600"
      >
        <i
          v-if="entry.msg.thinkingTruncated && !entry.msg.isStreaming"
          class="ph ph-warning text-amber-600"
          style="font-size: 11px"
          aria-hidden="true"
        ></i>
        <i v-else class="ph ph-brain text-slate-400/80" style="font-size: 11px"></i>
        <span
          class="text-[12.5px] font-semibold"
          :class="
            entry.msg.thinkingTruncated && !entry.msg.isStreaming
              ? 'text-slate-700'
              : !entry.msg.content && !entry.msg.isStreaming
                ? 'text-slate-700'
                : ''
          "
        >
          {{
            entry.msg.thinkingTruncated && !entry.msg.isStreaming
              ? t("chat:message.thinking_interrupted")
              : !entry.msg.content && !entry.msg.isStreaming
                ? t("chat:message.answer")
                : entry.msg.isStreaming
                  ? t("chat:message.thinking_live")
                  : t("chat:message.thinking")
          }}
        </span>
        <span
          v-if="thread.fmtThinkingMeta(entry.msg)"
          class="text-[11px] font-mono text-slate-400 font-normal tabular-nums"
          >· {{ thread.fmtThinkingMeta(entry.msg) }}</span
        >
        <i
          class="ph ph-caret-right text-slate-300 transition-transform group-open/think:rotate-90"
          style="font-size: 9px"
        ></i>

        <button
          v-if="
            entry.msg.isStreaming &&
            entry.idx === thread.lastAssistantIdx &&
            !entry.msg.content &&
            entry.msg.thinking
          "
          class="ml-2 inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-700 hover:bg-slate-100/80 rounded px-1.5 py-0.5 transition-colors"
          :title="t('chat:message.answer_now_title')"
          @click.stop.prevent="thread.respondNow(entry.idx)"
        >
          <i class="ph ph-fast-forward text-[10px]"></i>
          {{ t("chat:message.answer_now") }}
        </button>
      </summary>
      <div class="mt-1 pl-3 border-l-2 border-slate-200 ml-0.5">
        <StreamText
          class="text-[11.5px] text-slate-600 leading-relaxed whitespace-pre-wrap break-words font-mono max-h-52 overflow-y-auto custom-scrollbar m-0 bg-transparent"
          :text="entry.msg.thinking"
          :stream="entry.msg._stream?.thinking"
        />
      </div>
    </details>
  </div>
</template>
