<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/list/MessageList.vue — message thread: virtual window (top and bottom spacers), one row per stable entry (skipped while its entry does not change, grouped wake-ups included), reconnection bubble, compaction in progress. -->
<script setup lang="ts">
import { computed } from "vue";

import { LIST_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import ChatMessage from "../message/ChatMessage.vue";

const dom = useDomain(LIST_DOMAIN_KEY);
const emit = defineEmits<{ "zoom-image": [url: string]; edition: [text: string] }>();
// Reconnection bubble text: the other status titles (thinking, generation) do not re-render the list.
const reconnexion = computed(() =>
  dom.isThinking && !dom.compressionStatus && dom.reconnecting ? dom.statusText : "",
);
</script>

<template>
  <div
    v-if="dom.vsTopPad > 0"
    :style="{ height: dom.vsTopPad + 'px', overflowAnchor: 'none' }"
    aria-hidden="true"
  ></div>

  <ChatMessage
    v-for="entry in dom.visibleMessages"
    :key="entry.idx"
    :entry="entry"
    @zoom-image="(u: string) => emit('zoom-image', u)"
    @edition="(t: string) => emit('edition', t)"
  ></ChatMessage>

  <div
    v-if="dom.vsBotPad > 0"
    :style="{ height: dom.vsBotPad + 'px', overflowAnchor: 'none' }"
    aria-hidden="true"
  ></div>

  <div v-if="reconnexion" role="status" aria-live="polite" class="flex items-center gap-2 opacity-70">
    <i class="ph ph-spinner-gap animate-spin text-slate-400" style="font-size: 11px"></i>
    <span class="text-[11px] text-slate-400 font-medium">{{ reconnexion }}</span>
  </div>

  <transition name="fade">
    <div
      v-if="dom.compactionNotice && dom.compactionNotice.chatId === dom.currentChatId"
      role="status"
      aria-live="polite"
      class="flex gap-4 elpis-msg-assistant"
    >
      <div class="shrink-0 mt-0.5">
        <img
          :src="dom.appLogo"
          alt=""
          data-avatar-assistant
          class="w-9 h-9 rounded-full object-cover shadow-sm border border-slate-200"
        />
      </div>
      <div class="flex-1 min-w-0">
        <div class="flex items-baseline justify-between mb-1.5">
          <span class="font-bold text-[15px] text-slate-800">{{
            dom.currentSkin.brand ? dom.brandName : dom.settings.assistant_name || t("chat:list.assistant")
          }}</span>
        </div>
        <div class="text-[13.5px] leading-6 text-slate-500">
          <template v-if="dom.compactionNotice.state === 'running'">
            <i class="ph ph-arrows-in-simple mr-1 align-[-2px] text-slate-400"></i>
            <span class="font-medium text-slate-600">{{ t("chat:list.compaction_running") }}</span>
            <span class="font-mono tabular-nums text-slate-600 ml-1.5">{{
              t("chat:list.percent", { pct: dom.compactionNotice.pct || 0 })
            }}</span>
            <div class="mt-1.5 h-1 w-56 max-w-full bg-slate-200 rounded-full overflow-hidden">
              <div
                class="h-full bg-blue-500 rounded-full"
                :style="{ width: (dom.compactionNotice.pct || 0) + '%' }"
              ></div>
            </div>
          </template>
          <template v-else>
            <i class="ph ph-prohibit mr-1 align-[-2px] text-amber-500"></i>
            <span class="font-medium text-amber-600">{{ t("chat:list.compaction_skipped") }}</span>
            <span> {{ dom.compactionNotice.reason }}</span>
          </template>
        </div>
      </div>
    </div>
  </transition>
</template>
