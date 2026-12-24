<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/MoveMenu.vue — "Move to" entry of the conversation menu, unfolded in place: projects, out of the project, new project. -->
<script setup lang="ts">
import { computed, ref, watch } from "vue";

import { MENU_ITEM } from "../../../features/chat/page/chat-menu";
import type { ChatAction } from "../../../features/chat/page/chat-menu";
import type { ProjectsDomain } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";

const props = defineProps<{ chatId: string; projects: ProjectsDomain; menuOpen: boolean }>();
const emit = defineEmits<{ action: [action: ChatAction] }>();
const isOpen = ref(false);
const project = computed(() => props.projects.projectOf(props.chatId));
watch(
  () => props.menuOpen,
  () => (isOpen.value = false),
);
</script>

<template>
  <button
    type="button"
    role="menuitem"
    aria-haspopup="true"
    :aria-expanded="isOpen"
    :class="MENU_ITEM"
    data-conv-action="move"
    @click.stop="isOpen = !isOpen"
  >
    <i class="ph ph-folder text-slate-500" aria-hidden="true"></i> {{ t("projects:move_to") }}
    <i
      class="ph ph-caret-right ml-auto text-[11px] text-slate-500 transition-transform"
      :class="isOpen ? 'rotate-90' : ''"
      aria-hidden="true"
    ></i>
  </button>
  <div
    v-if="isOpen"
    class="pl-6 max-h-40 overflow-y-auto flex flex-col gap-0.5"
    role="group"
    :aria-label="t('projects:move_to')"
    data-conv-move-panel
  >
    <button
      v-for="x in projects.projects.filter((x) => x.id !== project)"
      :key="x.id"
      type="button"
      role="menuitem"
      :class="MENU_ITEM"
      :data-conv-move="x.id"
      @click="emit('action', `move:${x.id}`)"
    >
      <i class="ph ph-folder text-slate-500" aria-hidden="true"></i>
      <span class="truncate">{{ x.name }}</span>
    </button>
    <button
      v-if="project !== null"
      type="button"
      role="menuitem"
      :class="MENU_ITEM"
      data-conv-move="none"
      @click="emit('action', 'move:none')"
    >
      <i class="ph ph-folder-minus text-slate-500" aria-hidden="true"></i> {{ t("projects:move_out") }}
    </button>
    <button
      type="button"
      role="menuitem"
      :class="MENU_ITEM"
      data-conv-move="new"
      @click="emit('action', 'move:new')"
    >
      <i class="ph ph-folder-plus text-slate-500" aria-hidden="true"></i> {{ t("projects:new_menu") }}
    </button>
  </div>
</template>
