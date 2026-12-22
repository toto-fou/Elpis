<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatMenu.vue — "Conversation" menu entries: Rename… (F2), Search, Export › and Move to › (expanded in place), Archive, Delete; the parent carries role="menu". -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { EXPORT_FORMATS } from "../../../features/chat/page/chat-menu";
import type { ChatAction } from "../../../features/chat/page/chat-menu";
import { useProjects } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";

const props = defineProps<{ chatId: string }>();
const emit = defineEmits<{ action: [action: ChatAction] }>();
const exportOpen = ref(false);
const p = useProjects();
const moveOpen = ref(false);
const project = computed(() => p?.projectOf(props.chatId) ?? null);
const ITEM =
  "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors";
const SHORTCUT = "ml-auto font-mono text-[11px] text-slate-500";
const RENAME_KEY = "F2";
</script>

<template>
  <button
    type="button"
    role="menuitem"
    :class="ITEM"
    data-conv-action="renommer"
    @click="emit('action', 'renommer')"
  >
    <i class="ph ph-pencil-simple text-slate-500" aria-hidden="true"></i>
    {{ t("chat:page.chat_menu.rename") }}
    <kbd :class="SHORTCUT">{{ RENAME_KEY }}</kbd>
  </button>
  <button
    type="button"
    role="menuitem"
    :class="ITEM"
    data-conv-action="rechercher"
    @click="emit('action', 'rechercher')"
  >
    <i class="ph ph-magnifying-glass text-slate-500" aria-hidden="true"></i>
    {{ t("chat:page.chat_menu.search") }}
  </button>
  <button
    type="button"
    role="menuitem"
    aria-haspopup="true"
    :aria-expanded="exportOpen ? 'true' : 'false'"
    :class="ITEM"
    data-conv-action="exporter"
    @click.stop="exportOpen = !exportOpen"
  >
    <i class="ph ph-export text-slate-500" aria-hidden="true"></i> {{ t("chat:page.chat_menu.export") }}
    <i
      class="ph ph-caret-right ml-auto text-[11px] text-slate-500 transition-transform"
      :class="exportOpen ? 'rotate-90' : ''"
      aria-hidden="true"
    ></i>
  </button>
  <div
    v-if="exportOpen"
    class="pl-6 flex flex-col gap-0.5"
    role="group"
    :aria-label="t('chat:page.chat_menu.export')"
  >
    <button
      v-for="f in EXPORT_FORMATS"
      :key="f.id"
      type="button"
      role="menuitem"
      :class="ITEM"
      :data-conv-export="f.id"
      @click="emit('action', `exporter:${f.id}`)"
    >
      {{ t(f.label) }}
    </button>
  </div>
  <template v-if="p">
    <button
      type="button"
      role="menuitem"
      aria-haspopup="true"
      :aria-expanded="moveOpen ? 'true' : 'false'"
      :class="ITEM"
      data-conv-action="move"
      @click.stop="moveOpen = !moveOpen"
    >
      <i class="ph ph-folder text-slate-500" aria-hidden="true"></i> {{ t("projects:move_to") }}
      <i
        class="ph ph-caret-right ml-auto text-[11px] text-slate-500 transition-transform"
        :class="moveOpen ? 'rotate-90' : ''"
        aria-hidden="true"
      ></i>
    </button>
    <div
      v-if="moveOpen"
      class="pl-6 flex flex-col gap-0.5 max-h-56 overflow-y-auto"
      role="group"
      :aria-label="t('projects:move_to')"
    >
      <button
        v-for="x in p.projects.filter((x) => x.id !== project)"
        :key="x.id"
        type="button"
        role="menuitem"
        :class="ITEM"
        :data-conv-move="x.id"
        @click="emit('action', `move:${x.id}`)"
      >
        <span class="truncate">{{ x.name }}</span>
      </button>
      <button
        v-if="project !== null"
        type="button"
        role="menuitem"
        :class="ITEM"
        data-conv-move="none"
        @click="emit('action', 'move:none')"
      >
        {{ t("projects:move_out") }}
      </button>
      <button
        type="button"
        role="menuitem"
        :class="ITEM"
        data-conv-move="new"
        @click="emit('action', 'move:new')"
      >
        {{ t("projects:new_menu") }}
      </button>
    </div>
  </template>
  <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
  <button
    type="button"
    role="menuitem"
    :class="ITEM"
    data-conv-action="archiver"
    @click="emit('action', 'archiver')"
  >
    <i class="ph ph-archive text-slate-500" aria-hidden="true"></i> {{ t("chat:page.chat_menu.archive") }}
  </button>
  <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
  <button
    type="button"
    role="menuitem"
    :class="[ITEM, 'text-red-600 hover:bg-red-50 focus:bg-red-50']"
    data-conv-action="supprimer"
    @click="emit('action', 'supprimer')"
  >
    <i class="ph ph-trash text-red-500" aria-hidden="true"></i> {{ t("chat:page.chat_menu.delete") }}
  </button>
</template>
