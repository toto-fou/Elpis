<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/root/PageMenu.vue — context menu of the chat page (chats, projects, Studio images, files, folders, explorer background): role=menu, focus on the first entry, up/down arrows; Escape goes through the global cascade. -->
<script setup lang="ts">
import { computed } from "vue";

import { MENU_KEY } from "../../app/root/context-menu";
import { rootDomain } from "../../app/root/domain";
import { runChatAction } from "../../features/chat/page/chat-menu";
import type { ChatAction } from "../../features/chat/page/chat-menu";
import { HEADER_DOMAIN_KEY, useDomain } from "../../features/chat/page/domains";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ChatMenu from "../chat/page/ChatMenu.vue";
import TransitionMenu from "../common/TransitionMenu.vue";
import ProjectMenu from "../projects/ProjectMenu.vue";
import StudioTileMenu from "../studio/StudioTileMenu.vue";

interface FileEntry {
  action: string;
  icon: string;
  text: TextKey;
}

const c = rootDomain(MENU_KEY);
const chatDomain = useDomain(HEADER_DOMAIN_KEY);

const ATTACH: FileEntry = {
  action: "attach_chat",
  icon: "ph-paperclip text-slate-400",
  text: "shell:chrome.menu.attach_to_chat",
};
const DELETE: FileEntry = {
  action: "delete",
  icon: "ph-trash text-red-400",
  text: "common:actions.delete",
};
const CREATE: readonly FileEntry[] = [
  { action: "new_file", icon: "ph-file-plus text-blue-500", text: "shell:chrome.menu.new_file" },
  { action: "new_folder", icon: "ph-folder-plus text-blue-500", text: "shell:chrome.menu.new_folder" },
];
const COLLAPSE: FileEntry = {
  action: "collapse_all",
  icon: "ph-arrows-in-line-vertical text-slate-400",
  text: "shell:chrome.menu.collapse_all",
};
const TERMINAL: FileEntry = {
  action: "terminal_here",
  icon: "ph-terminal-window text-slate-400",
  text: "shell:chrome.menu.terminal_here",
};
const EDIT: readonly FileEntry[] = [
  { action: "rename", icon: "ph-pencil-simple text-slate-400", text: "common:actions.rename" },
  { action: "duplicate", icon: "ph-copy-simple text-slate-400", text: "shell:chrome.menu.duplicate" },
  { action: "copy_path", icon: "ph-copy text-slate-400", text: "shell:chrome.menu.copy_path" },
  { action: "download", icon: "ph-download-simple text-slate-400", text: "common:actions.download" },
];
const ZIP: FileEntry = {
  action: "download",
  icon: "ph-download-simple text-slate-400",
  text: "shell:chrome.menu.download_zip",
};

/** Files selected together (Ctrl/Shift + click): the menu then only offers the group's actions. */
const selected = computed(() => {
  const { type, item } = c.contextMenu;
  return type === "file" || type === "folder" ? (c.explorerMultiCount?.(item) ?? 0) : 0;
});
/** Entries of the explorer's menu, a line between two groups; none for the other menus. */
const fileGroups = computed<(readonly FileEntry[])[]>(() => {
  const { type } = c.contextMenu;
  if (type === "explorer-bg") return [[...CREATE, COLLAPSE, TERMINAL]];
  if (type !== "file" && type !== "folder") return [];
  if (selected.value > 1) return [[ATTACH, ZIP], [DELETE]];
  return [[...CREATE, TERMINAL], type === "file" ? [ATTACH, ...EDIT] : EDIT, [DELETE]];
});
/** Key that does the same on the selected row of the explorer. */
const shortcut = (action: string): string =>
  selected.value > 1
    ? ""
    : action === "rename"
      ? "F2"
      : action === "delete"
        ? t("shell:chrome.menu.delete_key")
        : "";

/** Right-click "Chat" menu: Rename, Archive, Delete go through the root; Search, Export through the chat. */
function chatAction(action: ChatAction): void {
  const item = c.contextMenu.item;
  if (action === "renommer" || action === "archiver" || action === "supprimer") {
    c.handleContextAction({ renommer: "rename", archiver: "archive", supprimer: "delete" }[action]);
    return;
  }
  // An action the root does not know only closes the menu, focus guard included.
  c.handleContextAction("fermer");
  if (item)
    void runChatAction(action, { id: String(item.id ?? ""), title: String(item.title ?? "") }, chatDomain);
}
</script>

<template>
  <TransitionMenu>
    <div
      v-show="c.contextMenu.isOpen"
      id="custom-context-menu"
      role="menu"
      :aria-label="t('shell:chrome.menu.label')"
      class="menu-ancre-gauche"
      :class="
        c.contextMenu.type === 'chat'
          ? 'elpis-bubble'
          : 'fixed z-[8000] bg-white border border-slate-200 shadow-xl rounded-xl py-1 min-w-[180px] overflow-y-auto'
      "
      :style="{
        left: c.contextMenu.x + 'px',
        ...(c.contextMenu.bottom === null
          ? { top: c.contextMenu.y + 'px', maxHeight: `calc(100vh - ${c.contextMenu.y + 8}px)` }
          : {
              bottom: c.contextMenu.bottom + 'px',
              maxHeight: `calc(100vh - ${c.contextMenu.bottom + 8}px)`,
            }),
      }"
      @keydown="c.onContextMenuKeydown"
    >
      <div v-if="c.contextMenu.type === 'chat'" class="elpis-rail-scroll">
        <ChatMenu
          :key="c.contextMenu.item?.id"
          :chat-id="String(c.contextMenu.item?.id ?? '')"
          :open="c.contextMenu.isOpen"
          @action="chatAction"
        />
      </div>
      <div v-if="c.contextMenu.type === 'project'" class="px-1 w-56">
        <ProjectMenu :project-id="c.contextMenu.item?.id ?? ''" @close="c.handleContextAction('close')" />
      </div>
      <div v-if="c.contextMenu.type === 'image'" class="px-1 w-56" data-studio-menu>
        <StudioTileMenu :image-id="c.contextMenu.item?.id ?? ''" @close="c.handleContextAction('close')" />
      </div>
      <div v-if="fileGroups.length" class="px-1">
        <div v-if="selected > 1" class="px-3 pt-1 pb-1.5 text-xs font-semibold text-slate-500">
          {{ t("shell:chrome.menu.items", { count: selected }) }}
        </div>
        <template v-for="(group, i) in fileGroups" :key="i">
          <div v-if="i" class="h-px bg-slate-100 my-1 mx-2"></div>
          <button
            v-for="e in group"
            :key="e.action"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-sm font-medium focus:outline-none rounded-lg flex items-center gap-2 transition-colors"
            :class="
              e === DELETE
                ? 'text-red-600 hover:bg-red-50 focus:bg-red-50'
                : 'text-slate-700 hover:bg-slate-100 focus:bg-slate-100'
            "
            @click="c.handleContextAction(e.action)"
          >
            <i class="ph" :class="e.icon"></i> {{ t(e.text)
            }}<kbd
              v-if="shortcut(e.action)"
              class="ml-auto text-[10px] font-mono"
              :class="e === DELETE ? 'text-red-300' : 'text-slate-400'"
              >{{ shortcut(e.action) }}</kbd
            >
          </button>
        </template>
      </div>
    </div>
  </TransitionMenu>
</template>
