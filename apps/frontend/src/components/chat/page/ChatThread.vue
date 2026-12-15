<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatThread.vue — chat scroll container: welcome, search, message thread, composer spacer. -->
<script setup lang="ts">
import { useTemplateRef } from "vue";

import { CHAT_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { publishElement } from "../../../features/chat/page/element";
import { followSlidePanels } from "../../../features/common/slide-panel";
import MessageList from "../list/MessageList.vue";
import ChatWelcome from "./ChatWelcome.vue";
import MessageSearch from "./MessageSearch.vue";

const emit = defineEmits<{
  container: [el: HTMLDivElement | null];
  welcome: [el: HTMLDivElement | null];
  "zoom-image": [url: string];
  edition: [text: string];
}>();
const conv = useDomain(CHAT_DOMAIN_KEY);
publishElement(useTemplateRef<HTMLDivElement>("container"), (el) => emit("container", el));
// Editor open or closed: the column width slides with it.
const column = useTemplateRef<HTMLDivElement>("column");
followSlidePanels(() => column.value);
</script>

<template>
  <div
    ref="container"
    class="elpis-fil flex-1 overflow-y-auto px-4 md:px-6 pb-4 md:pb-6 pt-16"
    :inert="!!conv.openingChat"
    :aria-busy="conv.openingChat ? 'true' : undefined"
  >
    <div
      ref="column"
      class="elpis-chat-col mx-auto transition-transform duration-300"
      :style="{
        maxWidth: !conv.showEditor || !conv.settings.enable_editor ? conv.settings.chat_width + '%' : '48rem',
      }"
    >
      <ChatWelcome v-if="conv.messages.length === 0" @host="emit('welcome', $event)" />
      <MessageSearch v-if="conv.messageSearchActive" />
      <MessageList @zoom-image="emit('zoom-image', $event)" @edition="emit('edition', $event)" />
      <div class="w-full shrink-0" :style="{ height: conv.chatBottomPad + 'px' }"></div>
    </div>
  </div>
</template>
