<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatMenu.vue — "Conversation" menu entries: Rename… (F2), Search, Export › (expanded in place), Move to › (likewise), Archive or Restore, Delete; the parent carries role="menu". -->
<script setup lang="ts">
import { computed, inject, ref } from "vue";

import { EXPORT_FORMATS, MENU_ITEM } from "../../../features/chat/page/chat-menu";
import type { ChatAction } from "../../../features/chat/page/chat-menu";
import { HEADER_DOMAIN_KEY } from "../../../features/chat/page/domains";
import { useProjects } from "../../../features/projects/projects";
import { t } from "../../../platform/i18n";
import MoveMenu from "./MoveMenu.vue";

/** `open`: the parent menu is shown, for a parent that keeps it mounted. */
const { chatId, open = true } = defineProps<{ chatId: string; open?: boolean }>();
const emit = defineEmits<{ action: [action: ChatAction] }>();
const exportOpen = ref(false);
const chat = inject(HEADER_DOMAIN_KEY, null);
const archived = computed(() => !!chat?.isArchived(chatId));
const p = useProjects();
const SHORTCUT = "ml-auto font-mono text-[11px] text-slate-500";
const RENAME_KEY = "F2";
</script>

<template>
  <button v-bind="MENU_ITEM" data-conv-action="renommer" @click="emit('action', 'renommer')">
    <i class="ph ph-pencil-simple text-slate-500" aria-hidden="true"></i>
    {{ t("chat:page.chat_menu.rename") }}
    <kbd :class="SHORTCUT">{{ RENAME_KEY }}</kbd>
  </button>
  <button v-bind="MENU_ITEM" data-conv-action="rechercher" @click="emit('action', 'rechercher')">
    <i class="ph ph-magnifying-glass text-slate-500" aria-hidden="true"></i>
    {{ t("chat:page.chat_menu.search") }}
  </button>
  <button
    v-bind="MENU_ITEM"
    aria-haspopup="true"
    :aria-expanded="exportOpen ? 'true' : 'false'"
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
      v-bind="MENU_ITEM"
      :data-conv-export="f.id"
      @click="emit('action', `exporter:${f.id}`)"
    >
      {{ t(f.label) }}
    </button>
  </div>
  <MoveMenu
    v-if="p?.projectsAvailable"
    :chat-id="chatId"
    :projects="p"
    :menu-open="open"
    @action="emit('action', $event)"
  />
  <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
  <button
    v-if="archived"
    v-bind="MENU_ITEM"
    data-conv-action="restaurer"
    @click="emit('action', 'restaurer')"
  >
    <i class="ph ph-arrow-u-up-left text-slate-500" aria-hidden="true"></i>
    {{ t("chat:page.chat_menu.restore") }}
  </button>
  <button v-else v-bind="MENU_ITEM" data-conv-action="archiver" @click="emit('action', 'archiver')">
    <i class="ph ph-archive text-slate-500" aria-hidden="true"></i> {{ t("chat:page.chat_menu.archive") }}
  </button>
  <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
  <button
    v-bind="MENU_ITEM"
    class="text-red-600 hover:bg-red-50 focus:bg-red-50"
    data-conv-action="supprimer"
    @click="emit('action', 'supprimer')"
  >
    <i class="ph ph-trash text-red-500" aria-hidden="true"></i> {{ t("chat:page.chat_menu.delete") }}
  </button>
</template>
