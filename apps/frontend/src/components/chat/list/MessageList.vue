<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/list/MessageList.vue — message thread: virtual window (top and bottom spacers), one row per stable entry (skipped while its entry does not change, grouped wake-ups included), reconnection bubble, manual compaction running or not applied. -->
<script setup lang="ts">
import { computed } from "vue";

import { LIST_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import ChatMessage from "../message/ChatMessage.vue";
import CompactionMarker from "../message/CompactionMarker.vue";

const dom = useDomain(LIST_DOMAIN_KEY);
const emit = defineEmits<{ "zoom-image": [url: string]; edition: [text: string] }>();
// Reconnection bubble text: the other status titles (thinking, generation) do not re-render the list.
const reconnexion = computed(() =>
  dom.isThinking && !dom.compressionStatus && dom.reconnecting ? dom.statusText : "",
);
const notice = computed(() =>
  dom.compactionNotice && dom.compactionNotice.chatId === dom.currentChatId ? dom.compactionNotice : null,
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
    <CompactionMarker
      v-if="notice"
      class="py-1"
      :state="notice.state === 'running' ? 'running' : 'skipped'"
      :since="notice.since"
      :figures="notice.reason ? [notice.reason] : []"
      :retry="notice.state !== 'running'"
      @retry="dom.manualCompress()"
    />
  </transition>
</template>
