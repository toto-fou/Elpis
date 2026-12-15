<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/HistoryList.vue — panel history grouped by date, apart from the panel: its updates (skin, settings) do not re-render it, because TransitionGroup reads each row's position on each render. -->
<script setup lang="ts">
import { computed } from "vue";

import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import HistoryRow from "./HistoryRow.vue";

const b = useDomain(BAR_DOMAIN_KEY);

// Flat history (group title then its chats): a chat keeps its key when changing group.
const rows = computed(() =>
  b.groupedHistory.flatMap((g) => [
    { key: "tranche-" + g.key, label: g.label, chat: null },
    ...g.items.map((chat) => ({ key: chat.id, label: "", chat })),
  ]),
);
</script>

<template>
  <!-- An archived or deleted row fades out, the next ones move up (.elpis-ligne-*, style.css); each row renders alone (HistoryRow). -->
  <TransitionGroup name="elpis-ligne" tag="div" class="relative flex flex-col space-y-px">
    <template v-for="l in rows" :key="l.key">
      <HistoryRow v-if="l.chat" :chat="l.chat" />
      <div
        v-else
        class="text-[11px] font-semibold tracking-[0.02em] text-slate-400 px-3 pt-4 pb-1.5 first:pt-1.5"
      >
        {{ l.label }}
      </div>
    </template>
  </TransitionGroup>
</template>
