<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/ChatMessage.vue — one thread row: avatar, header and actions, notice, editing, body; wake-ups that continue an agent reply join its bubble (one continuous reply, one footer at the end). -->
<script setup lang="ts">
import { computed, inject } from "vue";

import type { ResumeJob } from "@elpis/contracts";

import { THREAD_DOMAIN_KEY, PAGE_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { isWake } from "../../../features/chat/list/grouping";
import { turnTexts } from "../../../features/chat/message/timeline";
import { bubbleWait } from "../../../features/chat/message/background-tasks";
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";

import MessageBody from "./MessageBody.vue";

import type { MessageEntry } from "../../../features/chat/message/types";

const props = defineProps<{ entry: MessageEntry }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const emit = defineEmits<{ "zoom-image": [url: string]; edition: [text: string] }>();

const page = inject(PAGE_DOMAIN_KEY, null);
const NONE: readonly ResumeJob[] = [];

const members = computed(() => [props.entry, ...(props.entry.suite ?? [])]);
const last = computed(() => members.value[members.value.length - 1]?.idx);
// The end of the bubble still waits for a wake-up (footer hidden, "Waiting for …" or "Resuming…").
const wait = computed(() => (page ? bubbleWait(members.value, page, page.messages) : NONE));
// Copy, on the final footer, takes the texts of all the bubble's replies, in order.
const bubbleText = computed(() => {
  const replies = members.value.filter((m) => m.msg.role === "assistant");
  return replies.length > 1
    ? replies
        .map((m) => turnTexts(m.msg))
        .filter(Boolean)
        .join("\n\n")
    : undefined;
});
const final = (e: MessageEntry): boolean => e.idx === last.value;
const waitOf = (e: MessageEntry): readonly ResumeJob[] => (e.idx === last.value ? wait.value : NONE);
const textOf = (e: MessageEntry): string | undefined => (e.idx === last.value ? bubbleText.value : undefined);
const dimmed = computed(() => {
  const q = thread.messageSearchQ && thread.messageSearchActive ? thread.messageSearchQ.toLowerCase() : "";
  const texts = q ? members.value.map((m) => m.msg.content || "").filter(Boolean) : [];
  return texts.length > 0 && !texts.some((text) => text.toLowerCase().includes(q));
});
const flash = computed(
  () => thread.vsFlashIdx != null && members.value.some((m) => m.idx === thread.vsFlashIdx),
);
// Row-local values: switching the edited message only re-renders the two rows concerned.
const editing = computed(() => thread.editingMessageIndex === props.entry.idx);
const editText = computed({
  get: () => thread.editMessageText,
  set: (v: string) => emit("edition", v),
});

function isOpen(e: Event): boolean {
  return (e.target as HTMLDetailsElement).open;
}
</script>

<template>
  <div v-if="entry.msg.origin === 'job_wake'" :data-vs-idx="entry.idx" class="elpis-msg-wake" hidden></div>
  <!-- Document search notice stored before the RAG removal: kept hidden; drop once no install keeps one. -->
  <div
    v-else-if="entry.msg.role === 'notice' && entry.msg.kind === 'rag_search'"
    :data-vs-idx="entry.idx"
    class="elpis-msg-notice"
    hidden
  ></div>
  <div
    v-else
    :data-vs-idx="entry.idx"
    class="flex gap-4 group"
    :class="[
      entry.msg.role === 'user' ? 'elpis-msg-user' : 'elpis-msg-assistant',
      dimmed ? 'opacity-25' : '',
      flash ? 'vs-jump-flash' : '',
    ]"
  >
    <div class="shrink-0 mt-0.5">
      <div v-if="entry.msg.role === 'user'">
        <img
          v-if="thread.user.avatar"
          :src="'/avatars/' + thread.user.avatar"
          class="w-9 h-9 rounded-full object-cover border border-slate-200 shadow-sm"
        />
        <div
          v-else
          class="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 font-bold border border-slate-200"
        >
          <i class="ph ph-user text-lg"></i>
        </div>
      </div>
      <div v-else>
        <img
          :src="thread.appLogo"
          alt=""
          data-avatar-assistant
          class="w-9 h-9 rounded-full object-cover shadow-sm border border-slate-200"
        />
      </div>
    </div>

    <div class="flex-1 min-w-0">
      <div class="flex items-baseline justify-between mb-1.5">
        <span class="font-bold text-[15px] text-slate-800">{{
          entry.msg.role === "user"
            ? thread.user.username
            : thread.currentSkin.brand
              ? thread.brandName
              : thread.settings.assistant_name || t("chat:list.assistant")
        }}</span>
        <div
          class="flex gap-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
        >
          <button
            v-if="entry.msg.role === 'user' && !thread.isStreaming"
            :title="t('chat:message.row.edit_resend')"
            class="text-slate-400 hover:text-blue-600 p-1 transition-colors"
            @click="thread.startEditMessage(entry.idx)"
          >
            <i class="ph ph-pencil-simple text-base"></i>
          </button>
          <button
            v-if="entry.msg.role === 'user'"
            :title="t('chat:message.row.save_prompt')"
            class="text-slate-400 hover:text-blue-600 p-1"
            @click="thread.saveThisPrompt(entry.msg.content)"
          >
            <i class="ph ph-bookmark-simple text-base"></i>
          </button>
        </div>
      </div>

      <div v-if="entry.msg.role === 'notice'" class="text-[13.5px] leading-6 text-slate-500 py-0.5">
        <i class="ph ph-arrows-in-simple mr-1 align-[-2px] text-slate-400"></i>
        <span class="font-medium text-slate-600" :title="t('chat:message.row.compacted_title')">{{
          t("chat:message.row.compacted")
        }}</span>
        <span v-if="entry.msg.tokens_after" class="font-mono text-slate-600">
          ·
          {{ t("chat:message.row.compacted_tokens", { tokens: formatNumber(entry.msg.tokens_after) }) }}</span
        >
        <span v-if="entry.msg.ts" class="text-slate-400"> · {{ thread.fmtNoticeTs(entry.msg.ts) }}</span>
        <details
          v-if="entry.msg.summary"
          class="mt-0.5 group/compact"
          :open="!!entry.msg._compactOpen"
          @toggle="(e: Event) => thread.setMsgUi(entry, { _compactOpen: isOpen(e) })"
        >
          <summary
            class="list-none flex items-center gap-1.5 cursor-pointer select-none w-fit py-0.5 text-slate-400 hover:text-slate-600 transition-colors"
          >
            <span class="text-[12px] font-medium">{{ t("chat:message.row.view_summary") }}</span>
            <i
              class="ph ph-caret-right text-slate-300 transition-transform group-open/compact:rotate-90 shrink-0"
              style="font-size: 9px"
            ></i>
          </summary>
          <pre
            class="mt-1 ml-0.5 pl-3 border-l-2 border-slate-200 text-[11.5px] leading-relaxed text-slate-500 whitespace-pre-wrap break-words max-h-64 overflow-y-auto custom-scrollbar"
            >{{ entry.msg.summary }}</pre>
        </details>
      </div>
      <div v-else-if="editing" class="mt-1 mb-2">
        <textarea
          v-model="editText"
          data-edit-message-input
          class="w-full bg-white border border-blue-400 shadow-sm rounded-xl px-3 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 outline-none transition-colors text-slate-800 resize-y min-h-[80px] custom-scrollbar"
          @keydown.esc="thread.cancelEditMessage"
          @keydown.enter.ctrl.prevent="thread.submitEditMessage(entry.idx)"
          @keydown.enter.meta.prevent="thread.submitEditMessage(entry.idx)"
        ></textarea>
        <div class="text-[11px] text-slate-400 mt-1 select-none">
          {{ t("chat:message.row.edit_hint") }}
        </div>
        <div class="flex justify-end gap-2 mt-2">
          <button
            class="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg text-xs font-semibold transition-colors"
            @click="thread.cancelEditMessage"
          >
            {{ t("common:actions.cancel") }}
          </button>
          <button
            :disabled="thread.isStreaming"
            class="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors flex items-center gap-1.5 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed"
            @click="thread.submitEditMessage(entry.idx)"
          >
            <i class="ph ph-paper-plane-right"></i> {{ t("chat:message.row.send") }}
          </button>
        </div>
      </div>

      <template v-else>
        <MessageBody
          :entry="entry"
          :footer="final(entry)"
          :pending="waitOf(entry)"
          :text="textOf(entry)"
          @zoom-image="(u: string) => emit('zoom-image', u)"
        />
        <template v-for="s in entry.suite" :key="s.idx">
          <div v-if="isWake(s.msg)" :data-vs-part="s.idx"></div>
          <div v-else :data-vs-part="s.idx">
            <MessageBody
              :entry="s"
              :footer="final(s)"
              :pending="waitOf(s)"
              :text="textOf(s)"
              @zoom-image="(u: string) => emit('zoom-image', u)"
            />
          </div>
        </template>
      </template>
    </div>
  </div>
</template>
