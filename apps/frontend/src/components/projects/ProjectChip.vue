<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectChip.vue — composer chip of an empty chat: the project it will start in, chosen from a menu. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { focusFirst, navigateMenu } from "../../features/chat/page/menu-keyboard";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";

const p = useDomain(PROJECTS_KEY);
const open = ref(false);
const button = useTemplateRef<HTMLButtonElement>("button");
const menu = useTemplateRef<HTMLDivElement>("menu");
const ITEM =
  "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors";

function toggle(): void {
  open.value = !open.value;
  if (open.value) void nextTick(() => focusFirst(menu.value));
}
function close(): void {
  open.value = false;
  button.value?.focus();
}
function pick(id: number | null): void {
  p.chatProject = id;
  close();
}
async function create(): Promise<void> {
  open.value = false;
  const created = await p.createProject();
  if (created) p.chatProject = created.id;
}
function onKey(e: KeyboardEvent): void {
  if (e.key === "Escape") {
    e.stopPropagation();
    close();
  } else if (menu.value) navigateMenu(e, menu.value);
}
</script>

<template>
  <div class="relative" data-project-chip>
    <button
      ref="button"
      type="button"
      class="inline-flex items-center gap-1 h-7 px-1.5 rounded-lg text-xs font-medium transition-colors"
      :class="
        p.chatProject !== null || open
          ? 'bg-slate-100 text-slate-700'
          : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'
      "
      :title="t('projects:chip_title')"
      aria-haspopup="menu"
      :aria-expanded="open ? 'true' : 'false'"
      @click="toggle"
    >
      <i class="ph ph-folder text-sm" aria-hidden="true"></i>
      <span class="max-w-40 truncate">{{ p.projectName(p.chatProject) || t("projects:chip") }}</span>
    </button>
    <div v-if="open" class="fixed inset-0 z-[90]" @click="open = false"></div>
    <TransitionMenu up>
      <div
        v-if="open"
        ref="menu"
        role="menu"
        :aria-label="t('projects:chip_title')"
        class="menu-ancre-gauche absolute bottom-full left-0 mb-2 w-56 max-h-72 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl z-[100] p-1.5 space-y-0.5"
        @keydown="onKey"
      >
        <button type="button" role="menuitem" :class="ITEM" data-project-pick="none" @click="pick(null)">
          <span class="flex-1 truncate">{{ t("projects:none") }}</span>
          <i v-if="p.chatProject === null" class="ph ph-check text-blue-600" aria-hidden="true"></i>
        </button>
        <button
          v-for="x in p.projects"
          :key="x.id"
          type="button"
          role="menuitem"
          :class="ITEM"
          :data-project-pick="x.id"
          @click="pick(x.id)"
        >
          <span class="flex-1 truncate">{{ x.name }}</span>
          <i v-if="p.chatProject === x.id" class="ph ph-check text-blue-600" aria-hidden="true"></i>
        </button>
        <button type="button" role="menuitem" :class="ITEM" data-project-pick="new" @click="create">
          <i class="ph ph-plus text-slate-500" aria-hidden="true"></i> {{ t("projects:new_menu") }}
        </button>
      </div>
    </TransitionMenu>
  </div>
</template>
