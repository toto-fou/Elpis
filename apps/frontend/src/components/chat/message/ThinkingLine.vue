<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/ThinkingLine.vue — a turn's reasoning in place in the thread: "Thinking · 3 s", expandable; locked by the setting that hides reasoning; "Answer now" while it streams (text read from the carrier, `stream`). -->
<script setup lang="ts">
import { computed, useId } from "vue";

import { fmtDuration } from "../../../features/chat/tools/format";
import { t } from "../../../platform/i18n";

import LiveLabel from "../../common/LiveLabel.vue";
import StreamText from "../StreamText.vue";

/** Carrier reference for the reasoning being streamed. */
interface LiveText {
  readonly value: string;
}

const props = defineProps<{
  text: string;
  stream?: LiveText | null;
  ms: number | null;
  live: boolean;
  open: boolean;
  locked: boolean;
  answer: boolean;
}>();
const emit = defineEmits<{ toggle: []; answer: [] }>();
const id = useId();
const label = computed(() =>
  props.live
    ? t("chat:message.thinking_live")
    : props.ms !== null
      ? `${t("chat:message.thinking")} · ${fmtDuration(props.ms)}`
      : t("chat:message.thinking"),
);
</script>

<template>
  <div class="mb-1" data-reflexion>
    <div class="flex items-center gap-2">
      <button
        type="button"
        class="flex items-center gap-2 px-1.5 py-1 -mx-1.5 rounded-md text-left text-[13px] text-slate-500 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        :class="locked ? 'cursor-default' : 'hover:bg-slate-100 hover:text-slate-700'"
        :aria-expanded="locked ? undefined : open ? 'true' : 'false'"
        :aria-controls="locked ? undefined : id"
        :aria-disabled="locked ? 'true' : undefined"
        :title="locked ? t('chat:message.thinking_locked') : undefined"
        @click="locked || emit('toggle')"
      >
        <i class="ph ph-brain shrink-0 text-[14px]" aria-hidden="true"></i>
        <LiveLabel :live="live" :text="label" />
        <i v-if="locked" class="ph ph-lock-simple text-[11px] text-slate-400" aria-hidden="true"></i>
        <i
          v-else
          class="ph ph-caret-down text-[11px] text-slate-400 transition-transform"
          :class="open ? 'rotate-180' : ''"
          aria-hidden="true"
        ></i>
      </button>
      <button
        v-if="answer"
        type="button"
        class="min-h-6 inline-flex items-center gap-1 px-2 rounded-md text-[12px] text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        :title="t('chat:message.answer_now_title')"
        @click="emit('answer')"
      >
        <i class="ph ph-fast-forward text-[11px]" aria-hidden="true"></i>
        {{ t("chat:message.answer_now") }}
      </button>
    </div>
    <StreamText
      v-if="open && !locked"
      :id="id"
      class="mt-0.5 ml-1.5 pl-3 border-l-2 border-slate-200 text-[12px] text-slate-600 leading-relaxed whitespace-pre-wrap break-words font-mono max-h-52 overflow-y-auto custom-scrollbar m-0 bg-transparent"
      :text="props.text"
      :stream="props.stream"
    />
  </div>
</template>
