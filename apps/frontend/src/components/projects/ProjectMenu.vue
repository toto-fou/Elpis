<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectMenu.vue — entries of a project in the shared menu: new chat, open in the editor, edit, delete; the parent carries role="menu". -->
<script setup lang="ts">
import { computed } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ close: [] }>();
const p = useDomain(PROJECTS_KEY);
const project = computed(() => p.projects.find((x) => String(x.id) === props.projectId));
const ITEM =
  "w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-100 focus:bg-slate-100 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors";

/** The menu closes first and gives the focus back. */
function run(action: () => unknown): void {
  emit("close");
  void action();
}
</script>

<template>
  <template v-if="project">
    <button
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="chat"
      @click="run(() => project && p.startProjectChat(project.id))"
    >
      <i class="ph ph-plus w-4 text-center shrink-0 text-slate-500" aria-hidden="true"></i
      >{{ t("chat:page.sidebar.new_chat") }}
    </button>
    <button
      v-if="project.folder"
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="editor"
      @click="run(() => project && p.openProjectFolder(project.folder))"
    >
      <i class="ph ph-code w-4 text-center shrink-0 text-slate-500" aria-hidden="true"></i
      >{{ t("projects:menu_editor") }}
    </button>
    <button
      type="button"
      role="menuitem"
      :class="ITEM"
      data-menu-action="edit"
      @click="run(() => project && (p.openProject = project.id))"
    >
      <i class="ph ph-pencil-simple w-4 text-center shrink-0 text-slate-500" aria-hidden="true"></i
      >{{ t("projects:edit") }}
    </button>
    <div class="h-px bg-slate-100 my-1 mx-2" role="separator"></div>
    <button
      type="button"
      role="menuitem"
      class="w-full text-left px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 focus:bg-red-50 focus:outline-none rounded-lg flex items-center gap-2.5 transition-colors"
      data-menu-action="delete"
      @click="run(() => project && p.deleteProject(project))"
    >
      <i class="ph ph-trash w-4 text-center shrink-0 text-red-400" aria-hidden="true"></i
      >{{ t("common:actions.delete") }}
    </button>
  </template>
</template>
