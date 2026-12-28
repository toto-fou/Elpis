<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ChatHeader.vue — floating chat header: title (double-click to edit it) and "Conversation" menu; plan mode and settings live in the composer. -->
<script setup lang="ts">
import { nextTick, useTemplateRef } from "vue";

import { runChatAction } from "../../../features/chat/page/chat-menu";
import type { ChatAction } from "../../../features/chat/page/chat-menu";
import { HEADER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { focusFirst, navigateMenu } from "../../../features/chat/page/menu-keyboard";
import { useProjects } from "../../../features/projects/projects";
import { followSlidePanels } from "../../../features/common/glide";
import { t } from "../../../platform/i18n";
import { chatTitle } from "../../../utils/chat-title";
import { useLayer } from "../../../utils/layers";
import TransitionMenu from "../../common/TransitionMenu.vue";
import ChatMenu from "./ChatMenu.vue";

const ent = useDomain(HEADER_DOMAIN_KEY);
const p = useProjects();
const btn = useTemplateRef<HTMLButtonElement>("button");
const title = useTemplateRef<HTMLDivElement>("title");
followSlidePanels({ block: () => title.value, anchor: () => "left" });
followSlidePanels({ block: () => btn.value, anchor: () => "right" });
const menu = useTemplateRef<HTMLDivElement>("menu");

function toggle(): void {
  ent.showChatMenu = !ent.showChatMenu;
  if (ent.showChatMenu) void nextTick(() => focusFirst(menu.value));
}

function close(returnFocus: boolean): void {
  ent.showChatMenu = false;
  if (returnFocus) void nextTick(() => btn.value?.focus());
}

useLayer(
  () => ent.showChatMenu,
  () => close(true),
);

async function act(action: ChatAction): Promise<void> {
  close(true);
  const id = ent.currentChatId;
  if (id) await runChatAction(action, { id, title: ent.currentChatTitle }, ent);
}

function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") {
    e.stopPropagation();
    close(true);
  } else if (e.key === "F2") {
    e.preventDefault();
    void act("renommer");
  } else if (menu.value) navigateMenu(e, menu.value);
}
</script>

<template>
  <!-- Past both edges: the thread still shows there while a panel or the sidebar slides in, under it. -->
  <header
    class="absolute top-0 left-0 right-0 z-20 pointer-events-none"
    style="margin: 0 -100vw; padding: 0 100vw"
  >
    <div class="elpis-chat-topfade absolute inset-x-0 top-0 h-20"></div>
    <div class="relative flex items-start justify-between gap-3 px-3 md:px-4 pt-3">
      <div ref="title" class="flex items-center gap-2 min-w-0 pointer-events-auto">
        <button
          type="button"
          :title="
            ent.showSidebar
              ? t('chat:page.chat_header.close_sidebar')
              : t('chat:page.chat_header.open_sidebar')
          "
          :aria-label="
            ent.showSidebar
              ? t('chat:page.chat_header.close_sidebar')
              : t('chat:page.chat_header.open_sidebar')
          "
          :aria-expanded="ent.showSidebar ? 'true' : 'false'"
          class="lg:hidden w-8 h-8 flex items-center justify-center text-slate-500 hover:bg-slate-100 rounded-md transition-colors"
          @click="ent.showSidebar = !ent.showSidebar"
        >
          <i class="ph ph-list text-lg" aria-hidden="true"></i>
        </button>

        <button
          v-if="p && ent.currentChatId && p.projectName(p.chatProject)"
          type="button"
          class="flex items-center gap-1.5 min-w-0 rounded-md px-1.5 py-0.5 text-sm text-slate-500 hover:text-slate-700 hover:bg-slate-100/70 transition-colors"
          :title="t('projects:open')"
          data-chat-project
          @click="p.openProjectsPage(p.chatProject)"
        >
          <i class="ph ph-folder shrink-0" aria-hidden="true"></i>
          <span class="truncate max-w-[110px] md:max-w-[200px]">{{ p.projectName(p.chatProject) }}</span>
          <i class="ph ph-caret-right text-[11px] shrink-0" aria-hidden="true"></i>
        </button>

        <input
          v-if="ent.editingChatTitle"
          id="chat-title-edit-input"
          v-model="ent.chatTitleDraft"
          class="font-semibold text-base text-slate-800 bg-blue-50 border border-blue-300 rounded-md px-2 py-0.5 outline-none focus:ring-1 focus:ring-blue-500 max-w-[150px] md:max-w-[300px]"
          maxlength="200"
          :placeholder="t('chat:page.chat_header.title_placeholder')"
          @keydown.enter.prevent="ent.commitChatTitleEdit"
          @keydown.escape.prevent="ent.cancelChatTitleEdit"
          @blur="ent.commitChatTitleEdit"
        />
        <span
          v-else
          :title="ent.currentChatId ? t('chat:page.chat_header.rename_hint') : ''"
          class="text-sm font-medium text-slate-500 truncate max-w-[160px] md:max-w-[340px]"
          :class="[
            ent.currentChatId
              ? 'cursor-text hover:text-slate-700 hover:bg-slate-100/70 rounded-md px-1.5 py-0.5 -mx-1.5 transition-colors'
              : '',
            ent.titleFlash ? 'elpis-title-flash' : '',
          ]"
          @dblclick="ent.startChatTitleEdit"
          >{{ ent.currentChatId ? chatTitle(ent.currentChatTitle) : "" }}</span
        >
      </div>

      <div v-if="ent.currentChatId" class="flex gap-1 items-center pointer-events-auto">
        <div class="relative" @click.stop>
          <button
            ref="button"
            type="button"
            :title="t('chat:page.chat_header.menu')"
            :aria-label="t('chat:page.chat_header.menu')"
            aria-haspopup="menu"
            :aria-expanded="ent.showChatMenu ? 'true' : 'false'"
            class="w-8 h-8 flex items-center justify-center rounded-md transition-colors"
            :class="
              ent.showChatMenu
                ? 'text-blue-600 bg-blue-50'
                : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'
            "
            data-menu-conversation
            @click="toggle"
          >
            <i class="ph ph-dots-three-outline-vertical text-lg" aria-hidden="true"></i>
          </button>
          <div v-if="ent.showChatMenu" class="fixed inset-0 z-40" @click="close(false)"></div>
          <TransitionMenu>
            <div
              v-if="ent.showChatMenu"
              ref="menu"
              role="menu"
              :aria-label="t('chat:page.chat_header.menu')"
              class="menu-ancre-droite absolute right-0 top-full mt-1.5 w-56 bg-white border border-slate-200 rounded-xl shadow-xl z-50 p-1.5 space-y-0.5"
              @keydown="onKey"
            >
              <ChatMenu :chat-id="ent.currentChatId ?? ''" @action="act" />
            </div>
          </TransitionMenu>
        </div>
      </div>
    </div>
  </header>
</template>
