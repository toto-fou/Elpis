<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/HistoryRow.vue — conversation of the sidebar: icon (project, conversation, box to check), title, feather while a reply is written, menu on right click, F2 renames; rendered alone when what it shows changes. -->
<script setup lang="ts">
import { computed } from "vue";

import { rowPress } from "../../../features/chat/history/opening";
import { BAR_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { useProjects } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";

const props = defineProps<{ id: string; title: string; projectId?: unknown; renamed?: boolean }>();
const b = useDomain(BAR_DOMAIN_KEY);
const p = useProjects();
const project = computed(() => p?.projectName(props.projectId) ?? "");
const current = computed(
  () => !b.chatSelectMode && b.currentView === "chat" && (b.openingChat ?? b.currentChatId) === props.id,
);
const checked = computed(() => (b.chatSelectMode ? b.chatSelected.includes(props.id) : undefined));
const running = computed(() => b.activeRunIds.includes(props.id));
const menuOpen = computed(() => b.contextMenu.isOpen && b.contextMenu.item?.id === props.id);

/** Every feather swings on the same beat. */
function inStep(e: AnimationEvent): void {
  for (const a of (e.target as Element).getAnimations()) a.startTime = 0;
}
</script>

<template>
  <div
    data-chat-row
    :data-chat-id="id"
    :data-menu="menuOpen || null"
    class="elpis-rail-chat"
    @contextmenu.prevent="b.openContextMenu($event, 'chat', { id, title })"
  >
    <button
      type="button"
      data-chat-open
      class="elpis-rail-row"
      :title="title"
      :aria-current="current ? 'page' : undefined"
      :aria-pressed="checked"
      @pointerdown="rowPress($event, id, b)"
      @click="b.chatSelectMode ? b.toggleChatSelect(id) : b.loadChat(id)"
      @keydown.f2.prevent="b.renameChat(id, title)"
    >
      <i v-if="b.chatSelectMode" class="ph ph-check elpis-rail-check" aria-hidden="true"></i>
      <i
        v-else-if="project"
        class="ph ph-folder"
        role="img"
        :aria-label="project"
        :title="project"
        data-row-project
      ></i>
      <i v-else class="ph ph-text-align-left" aria-hidden="true"></i>
      <span :class="{ 'elpis-title-flash': renamed }">{{ title }}</span>
      <i
        v-if="running"
        class="ph ph-feather elpis-rail-feather"
        role="img"
        :aria-label="t('chat:page.history_row.generating_label')"
        :title="t('chat:page.history_row.generating')"
        @animationstart="inStep"
      ></i>
    </button>
  </div>
</template>
