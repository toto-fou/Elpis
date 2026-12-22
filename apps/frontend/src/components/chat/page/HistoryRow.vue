<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/HistoryRow.vue — panel history row: open (read started on press), selection box, right-click menu, F2 renames, generation dot; rendered alone when what it reads changes. -->
<script setup lang="ts">
import { computed } from "vue";

import { rowPress, forgetPreload } from "../../../features/chat/history/opening";
import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import type { ChatListItem } from "../../../features/chat/page/types";
import { useProjects } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";

const props = defineProps<{ chat: ChatListItem }>();
const b = useDomain(BAR_DOMAIN_KEY);
const p = useProjects();
const project = computed(() => p?.projectName(props.chat.project_id) ?? "");

// Per-row computed states: a chat change or a run poll only re-renders the rows touched.
const current = computed(
  () => !b.chatSelectMode && b.currentView === "chat" && (b.openingChat ?? b.currentChatId) === props.chat.id,
);
const checked = computed(() => b.chatSelectMode && b.chatSelected.includes(props.chat.id));
const inProgress = computed(() => b.activeRunIds.includes(String(props.chat.id)));
</script>

<template>
  <div
    data-chat-row
    :data-chat-id="chat.id"
    class="relative h-[30px] rounded-lg flex items-center group transition-colors select-none"
    :class="
      current
        ? 'bg-blue-600/20 text-white font-medium'
        : 'text-slate-300 hover:bg-white/[0.05] hover:text-white'
    "
    @contextmenu.prevent="b.openContextMenu($event, 'chat', chat)"
  >
    <!-- Title: opens (or checks in selection mode); actions on right click or the Menu key, F2 renames. -->
    <button
      type="button"
      data-chat-open
      class="flex-1 min-w-0 h-full pl-3 pr-2 rounded-lg flex items-center gap-2 text-left cursor-pointer"
      :aria-current="current ? 'page' : undefined"
      :aria-pressed="b.chatSelectMode ? (checked ? 'true' : 'false') : undefined"
      @pointerdown="rowPress($event, chat.id, b)"
      @pointerleave="forgetPreload"
      @pointercancel="forgetPreload"
      @dragstart="forgetPreload"
      @click="b.chatSelectMode ? b.toggleChatSelect(chat.id) : b.loadChat(chat.id)"
      @keydown.f2.prevent="b.renameChat(chat.id, chat.title)"
    >
      <span
        v-if="b.chatSelectMode"
        aria-hidden="true"
        class="shrink-0 w-4 h-4 rounded border flex items-center justify-center transition-colors"
        :class="checked ? 'bg-blue-600 border-blue-600' : 'border-white/25 group-hover:border-white/50'"
      >
        <i v-if="checked" class="ph ph-check text-white text-[10px]"></i>
      </span>
      <span class="truncate flex-1 text-[13.5px]" :class="chat._renamed ? 'elpis-title-flash' : ''">{{
        chat.title
      }}</span>
      <span
        v-if="project"
        class="flex items-center gap-1 max-w-[84px] shrink-0 text-[11px] font-normal text-slate-400"
        :title="project"
        data-row-project
      >
        <i class="ph ph-folder shrink-0" aria-hidden="true"></i><span class="truncate">{{ project }}</span>
      </span>
      <!-- Run in progress (all tabs, all devices): breathing accent dot (still under reduced motion). -->
      <span
        v-if="inProgress"
        class="elpis-run-dot shrink-0"
        role="img"
        :aria-label="t('chat:page.history_row.generating_label')"
        :title="t('chat:page.history_row.generating')"
      ></span>
    </button>
  </div>
</template>
