<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/MessageFooter.vue — footer of a finished reply: metrics (full, essential or hidden per Settings), browser captures (outside the classic layout) and actions (copy, details, regenerate, read); `texte` replaces the copied or read content (grouped bubble). -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";

import { turnCaptures, viewerCaptures } from "../../../features/chat/message/turn-captures";
import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import type { MessageEntry } from "../../../features/chat/message/types";
import { useChatPreferences } from "../../../features/settings/chat-display";
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";

const props = defineProps<{ entry: MessageEntry; text?: string }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const pref = useChatPreferences();
const captures = computed(() =>
  pref.workflow === "classic" ? [] : viewerCaptures(turnCaptures(props.entry.msg)).items,
);
// "Copy" confirms in place: check mark and "Reply copied" label for 1.5 s (a failure stays a toast).
const copied = ref(false);
let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
async function copy(): Promise<void> {
  if ((await thread.copyAssistantMessage(props.text ?? props.entry.msg.content)) !== true) return;
  copied.value = true;
  globalThis.clearTimeout(timer);
  timer = globalThis.setTimeout(() => (copied.value = false), 1500);
}
onBeforeUnmount(() => globalThis.clearTimeout(timer));
</script>

<template>
  <div
    v-if="
      entry.msg.role === 'assistant' && !entry.msg.isStreaming && (!entry.msg.isError || !!entry.msg.content)
    "
    class="mt-2 flex items-center justify-between gap-3"
  >
    <div
      v-if="
        pref.metrics !== 'hidden' &&
        !thread.isImageMessage(entry.msg) &&
        entry.msg.metrics &&
        (entry.msg.metrics.model ||
          entry.msg.metrics.duration ||
          (pref.metrics === 'full' && entry.msg.metrics.write_tps))
      "
      class="flex flex-wrap items-center gap-x-2 gap-y-0.5 whitespace-nowrap text-[11px] text-slate-400 font-mono select-none min-w-0"
      :title="thread.metricsTooltip(entry.msg.metrics)"
      data-metriques
    >
      <i class="ph ph-gauge text-slate-300" style="font-size: 11px"></i>
      <span v-if="entry.msg.metrics.model" class="truncate max-w-[200px]">{{ entry.msg.metrics.model }}</span>
      <span
        v-if="entry.msg.metrics.model && (entry.msg.metrics.duration || entry.msg.metrics.write_tps)"
        class="text-slate-300"
        >·</span
      >
      <span v-if="entry.msg.metrics.duration" class="tabular-nums">{{
        thread.fmtElapsed(entry.msg.metrics.duration)
      }}</span>
      <template v-if="pref.metrics === 'full'">
        <span v-if="entry.msg.metrics.duration && entry.msg.metrics.read_tps" class="text-slate-300">·</span>
        <span v-if="entry.msg.metrics.read_tps" :title="t('chat:message.footer.prefill_speed')">{{
          t("chat:message.footer.read_rate", { rate: entry.msg.metrics.read_tps })
        }}</span>
        <span v-if="entry.msg.metrics.read_tps && entry.msg.metrics.write_tps" class="text-slate-300">·</span>
        <span v-if="entry.msg.metrics.write_tps" :title="t('chat:message.footer.generation_speed')">{{
          t("chat:message.footer.write_rate", { rate: entry.msg.metrics.write_tps })
        }}</span>
        <span v-if="thread.thinkingTokensOf(entry.msg.metrics)" class="text-slate-300">·</span>
        <span
          v-if="thread.thinkingTokensOf(entry.msg.metrics)"
          :title="
            t(
              entry.msg.metrics.thinking_tokens_estimated
                ? 'chat:message.footer.thinking_title_estimated'
                : 'chat:message.footer.thinking_title',
              {
                thinking: thread.fmtThinkingTokens(entry.msg.metrics),
                output: formatNumber(entry.msg.metrics.output_tokens || 0),
              },
            )
          "
          class="flex items-center gap-1"
        >
          <i class="ph ph-brain" style="font-size: 10px"></i>
          {{
            t("chat:message.footer.thinking_short", { tokens: thread.fmtThinkingTokens(entry.msg.metrics) })
          }}
        </span>
        <span v-if="thread.cachePctOf(entry.msg.metrics)" class="text-slate-300">·</span>
        <span v-if="thread.cachePctOf(entry.msg.metrics)" :title="thread.cacheTitle(entry.msg.metrics)">{{
          t("chat:message.footer.cache", { pct: thread.cachePctOf(entry.msg.metrics) })
        }}</span>
        <span v-if="entry.msg.metrics.kv_cache && entry.msg.metrics.kv_cache.total" class="text-slate-300"
          >·</span
        >
        <span
          v-if="entry.msg.metrics.kv_cache && entry.msg.metrics.kv_cache.total"
          :title="
            t('chat:message.footer.context_title', {
              used: entry.msg.metrics.kv_cache.used,
              total: entry.msg.metrics.kv_cache.total,
              pct: entry.msg.metrics.kv_cache.pct,
            })
          "
          class="flex items-center gap-1"
          :class="thread.kvDimClass(entry.msg.metrics.kv_cache.pct)"
        >
          <i class="ph ph-database" style="font-size: 10px"></i>
          {{ thread.fmtKvCache(entry.msg.metrics) }}
        </span>
      </template>
    </div>
    <div v-else></div>

    <button
      v-if="captures.length"
      type="button"
      class="shrink-0 mr-auto flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-500 hover:text-blue-600 hover:bg-slate-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      data-voir-captures
      @click="thread.openImageViewer(captures, 0, { captures: true })"
    >
      <i class="ph ph-images text-[13px]" aria-hidden="true"></i
      >{{ t("chat:message.footer.captures", { count: captures.length }) }}
    </button>

    <div
      class="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity shrink-0"
    >
      <button
        v-if="!thread.isImageMessage(entry.msg)"
        :title="t('chat:message.footer.copy')"
        :aria-label="copied ? t('chat:message.footer.copied') : t('chat:message.footer.copy')"
        class="hover:bg-slate-100 rounded-md p-1 transition-colors"
        :class="copied ? 'text-green-600' : 'text-slate-400 hover:text-blue-600'"
        data-copier
        @click="copy"
      >
        <i class="ph text-[14px]" :class="copied ? 'ph-check' : 'ph-copy'" aria-hidden="true"></i>
      </button>
      <span v-if="!thread.isImageMessage(entry.msg)" class="sr-only" role="status">{{
        copied ? t("chat:message.footer.copied") : ""
      }}</span>
      <button
        v-if="entry.msg.run_ids && entry.msg.run_ids.length"
        :title="t('chat:message.footer.details_title')"
        :aria-label="t('chat:message.footer.details_label')"
        class="text-slate-400 hover:text-blue-600 hover:bg-slate-100 rounded-md p-1 transition-colors"
        @click="thread.openRunDetails(entry.msg)"
      >
        <i class="ph ph-list-magnifying-glass text-[14px]"></i>
      </button>
      <button
        v-if="!thread.isStreaming"
        :title="
          thread.isImageMessage(entry.msg)
            ? t('chat:message.footer.regenerate_images')
            : t('chat:message.footer.regenerate')
        "
        class="text-slate-400 hover:text-blue-600 hover:bg-slate-100 rounded-md p-1 transition-colors"
        @click="thread.retryGeneration(entry.idx)"
      >
        <i class="ph ph-arrow-clockwise text-[14px]"></i>
      </button>
      <button
        v-if="thread.voiceCanRead && !thread.isImageMessage(entry.msg)"
        :title="
          thread.voiceReadingIdx === entry.idx
            ? t('chat:message.footer.stop_reading')
            : t('chat:message.footer.read_aloud')
        "
        :aria-label="
          thread.voiceReadingIdx === entry.idx
            ? t('chat:message.footer.stop_reading')
            : t('chat:message.footer.read_answer_aloud')
        "
        class="rounded-md p-1 transition-colors"
        :class="
          thread.voiceReadingIdx === entry.idx
            ? 'text-blue-600 bg-blue-50'
            : 'text-slate-400 hover:text-blue-600 hover:bg-slate-100'
        "
        @click="thread.speakMessage(entry.idx, text ?? entry.msg.content)"
      >
        <i
          class="ph text-[14px]"
          :class="thread.voiceReadingIdx === entry.idx ? 'ph-stop' : 'ph-speaker-high'"
        ></i>
      </button>
    </div>
  </div>
</template>
