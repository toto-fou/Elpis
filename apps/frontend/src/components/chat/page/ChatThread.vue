<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatThread.vue — chat scroll container: welcome, search, message thread, composer spacer. -->
<script setup lang="ts">
import { useTemplateRef } from "vue";

import { CHAT_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { publishElement } from "../../../features/chat/page/element";
import { followSlidePanels } from "../../../features/common/glide";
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
const container = useTemplateRef<HTMLDivElement>("container");
publishElement(container, (el) => emit("container", el));
// Panel open or closed: the thread slides with it, its text aligned on the left (the welcome on its middle).
const column = useTemplateRef<HTMLDivElement>("column");
followSlidePanels({
  block: () => container.value,
  measured: () => column.value,
  anchor: () => (conv.messages.length ? "left" : "center"),
  hold: holdReading,
});
/** The line being read stays where it is on the screen when the thread takes another width; stuck to the bottom, the thread stays there by itself. */
function holdReading(): () => void {
  const el = container.value;
  const col = column.value;
  if (!el || !col || el.scrollHeight - el.scrollTop - el.clientHeight <= 4) return () => {};
  const { top, bottom } = el.getBoundingClientRect();
  const x = col.getBoundingClientRect().left + 72;
  for (let y = top + 72; y < bottom; y += 24) {
    const line: Element | null = col.ownerDocument.elementFromPoint(x, y);
    if (!line || line === col || !col.contains(line)) continue;
    const at = line.getBoundingClientRect().top;
    return () => void (line.isConnected && (el.scrollTop += line.getBoundingClientRect().top - at));
  }
  return () => {};
}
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
