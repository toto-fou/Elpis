<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectMenu.vue — entries of a project in the shared menu: new chat, open in the editor, edit, delete; the parent carries role="menu". -->
<script setup lang="ts">
import type { Project } from "@elpis/contracts";
import { computed } from "vue";

import { MENU_ITEM } from "../../features/chat/page/chat-menu";
import { useDomain } from "../../features/chat/page/domains";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ close: [] }>();
const p = useDomain(PROJECTS_KEY);
const project = computed(() => p.projects.find((x) => String(x.id) === props.projectId));

/** The menu closes first and gives the focus back. */
function run(action: (x: Project) => unknown): void {
  const x = project.value;
  emit("close");
  if (x) void action(x);
}
</script>

<template>
  <template v-if="project">
    <button
      type="button"
      role="menuitem"
      :class="MENU_ITEM"
      data-menu-action="chat"
      @click="run((x) => p.startProjectChat(x.id))"
    >
      <i class="ph ph-plus w-4 text-center shrink-0 text-slate-500" aria-hidden="true"></i
      >{{ t("chat:page.sidebar.new_chat") }}
    </button>
    <button
      v-if="project.folder && p.settings.enable_editor"
      type="button"
      role="menuitem"
      :class="MENU_ITEM"
      data-menu-action="editor"
      @click="run((x) => p.openProjectFolder(x.folder))"
    >
      <i class="ph ph-code w-4 text-center shrink-0 text-slate-500" aria-hidden="true"></i
      >{{ t("chat:render.open_in_editor") }}
    </button>
    <button
      type="button"
      role="menuitem"
      :class="MENU_ITEM"
      data-menu-action="edit"
      @click="run((x) => (p.openProject = x.id))"
    >
      <i class="ph ph-pencil-simple w-4 text-center shrink-0 text-slate-500" aria-hidden="true"></i
      >{{ t("common:actions.edit") }}
    </button>
    <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
    <button
      type="button"
      role="menuitem"
      class="w-full text-left px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 focus:bg-red-50 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors"
      data-menu-action="delete"
      @click="run(p.deleteProject)"
    >
      <i class="ph ph-trash w-4 text-center shrink-0 text-red-400" aria-hidden="true"></i
      >{{ t("common:actions.delete") }}
    </button>
  </template>
</template>
