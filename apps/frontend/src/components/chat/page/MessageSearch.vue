<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/MessageSearch.vue — in-conversation search bar: input, previous and next result (Enter, Shift+Enter), close (Escape or button). -->
<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";

import { CHAT_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { neighborPosition, foundRanks } from "../../../features/chat/page/message-search";
import { t } from "../../../platform/i18n";

const conv = useDomain(CHAT_DOMAIN_KEY);
const ranks = computed(() => foundRanks(conv.messages, conv.messageSearchQ));
const position = ref(-1);
watch(ranks, () => (position.value = -1));

const counter = computed(() =>
  position.value >= 0
    ? `${position.value + 1} / ${ranks.value.length}`
    : t("chat:page.message_search.results", { count: conv.messageSearchCount }),
);

function go(direction: 1 | -1): void {
  const p = neighborPosition(position.value, ranks.value.length, direction);
  const rank = ranks.value[p];
  if (rank === undefined) return;
  position.value = p;
  conv.scrollToMessage(rank, { place: ".elpis-search-hl" });
}

// Opened on the words of a chat just found: at their first place.
onMounted(() => go(1));

function close(): void {
  conv.messageSearchActive = false;
  conv.messageSearch = "";
}

function onEntry(e: KeyboardEvent): void {
  e.preventDefault();
  go(e.shiftKey ? -1 : 1);
}
const BUTTON =
  "w-7 h-7 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed";
</script>

<template>
  <div class="sticky top-0 z-10">
    <div
      class="flex items-center gap-1 pl-3 pr-1.5 py-1 bg-white border border-blue-200 rounded-xl shadow-sm focus-within:ring-2 focus-within:ring-blue-400"
      role="search"
      :aria-label="t('chat:page.message_search.label')"
    >
      <i class="ph ph-magnifying-glass text-slate-400 text-sm shrink-0" aria-hidden="true"></i>
      <input
        v-model="conv.messageSearch"
        type="text"
        :placeholder="t('chat:page.message_search.placeholder')"
        :aria-label="t('chat:page.message_search.label')"
        class="flex-1 min-w-0 px-1.5 py-1.5 bg-transparent text-sm outline-none"
        @keydown.escape="close"
        @keydown.enter="onEntry"
      />
      <span
        v-if="conv.messageSearchQ"
        class="shrink-0 px-1 text-[11px] text-blue-600 font-semibold tabular-nums"
        aria-live="polite"
        data-recherche-compteur
        >{{ counter }}</span
      >
      <button
        type="button"
        :class="BUTTON"
        :title="t('chat:page.message_search.previous_title')"
        :aria-label="t('chat:page.message_search.previous')"
        :disabled="!ranks.length"
        data-recherche-precedent
        @click="go(-1)"
      >
        <i class="ph ph-caret-up text-sm" aria-hidden="true"></i>
      </button>
      <button
        type="button"
        :class="BUTTON"
        :title="t('chat:page.message_search.next_title')"
        :aria-label="t('chat:page.message_search.next')"
        :disabled="!ranks.length"
        data-recherche-suivant
        @click="go(1)"
      >
        <i class="ph ph-caret-down text-sm" aria-hidden="true"></i>
      </button>
      <button
        type="button"
        :class="BUTTON"
        :title="t('chat:page.message_search.close_title')"
        :aria-label="t('chat:page.message_search.close')"
        data-recherche-fermer
        @click="close"
      >
        <i class="ph ph-x text-sm" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
