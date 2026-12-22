<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectFolder.vue — sandbox folder of a project: linked or created, its files, opened in the editor or the terminal. -->
<script setup lang="ts">
import type { NoeudArbre, Project } from "@elpis/contracts";
import { ref, watch } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { fileMeta } from "../../features/editor/file-meta";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";

const props = defineProps<{ project: Project }>();
const p = useDomain(PROJECTS_KEY);
const ROOT = "/work/";
const BUTTON =
  "inline-flex items-center gap-1.5 px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors";
/** Items of the folder; `null`: it is not there; `undefined`: not read yet. */
const items = ref<NoeudArbre[] | null>();
const suggestions = ref<string[]>([]);
const choosing = ref(false);
const typed = ref("");
const busy = ref(false);
const failed = ref(false);

async function read(): Promise<void> {
  const folder = props.project.folder;
  const found = folder ? await p.projectFolderItems(folder) : undefined;
  if (folder !== props.project.folder) return;
  items.value = found;
  failed.value = !!folder && found === undefined;
}

async function choose(): Promise<void> {
  typed.value = props.project.folder || props.project.name;
  choosing.value = true;
  const root = await p.projectFolderItems("");
  suggestions.value = (root ?? []).filter((n) => n.type === "folder").map((n) => n.path);
}

async function link(path: string): Promise<void> {
  busy.value = true;
  if (await p.setProjectFolder(props.project, path)) choosing.value = false;
  busy.value = false;
}

watch(() => props.project, read, { immediate: true });
</script>

<template>
  <form v-if="choosing" class="flex flex-wrap items-center gap-2" @submit.prevent="link(typed)">
    <span class="text-[13px] text-slate-500 font-mono">{{ ROOT }}</span>
    <input
      v-model="typed"
      type="text"
      list="project-folders"
      maxlength="400"
      :aria-label="t('projects:folder_path')"
      class="flex-1 min-w-40 px-3 h-9 rounded-lg border border-slate-200 bg-white text-sm text-slate-800 outline-none focus:border-blue-500"
      data-project-folder-path
    />
    <datalist id="project-folders">
      <option v-for="s in suggestions" :key="s" :value="s"></option>
    </datalist>
    <button type="button" :class="BUTTON" @click="choosing = false">{{ t("common:actions.cancel") }}</button>
    <button
      type="submit"
      :disabled="busy || !typed.trim()"
      class="px-3.5 min-h-8 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
      data-project-folder-link
    >
      {{ t("common:actions.save") }}
    </button>
    <p class="w-full text-xs text-slate-500">{{ t("projects:folder_path_help") }}</p>
  </form>

  <div v-else-if="!project.folder" class="py-10 flex flex-col items-center gap-3">
    <p class="text-center text-sm text-slate-500">{{ t("projects:folder_none") }}</p>
    <button type="button" :class="BUTTON" data-project-folder-choose @click="choose">
      <i class="ph ph-folder-plus" aria-hidden="true"></i> {{ t("projects:folder_choose") }}
    </button>
  </div>

  <template v-else>
    <div class="flex flex-wrap items-center gap-2">
      <span
        class="flex-1 min-w-40 truncate text-sm font-mono text-slate-700"
        :title="ROOT + project.folder"
        >{{ ROOT + project.folder }}</span
      >
      <template v-if="items">
        <button
          type="button"
          :class="BUTTON"
          data-project-folder-editor
          @click="p.openProjectFolder(project.folder)"
        >
          <i class="ph ph-code" aria-hidden="true"></i> {{ t("projects:folder_editor") }}
        </button>
        <button type="button" :class="BUTTON" @click="p.openProjectFolder(project.folder, true)">
          <i class="ph ph-terminal-window" aria-hidden="true"></i> {{ t("projects:folder_terminal") }}
        </button>
      </template>
      <button type="button" :class="BUTTON" @click="choose">{{ t("projects:folder_change") }}</button>
      <button type="button" :disabled="busy" :class="BUTTON" data-project-folder-unlink @click="link('')">
        {{ t("projects:folder_unlink") }}
      </button>
    </div>
    <button v-if="failed" type="button" :class="BUTTON" class="self-start" @click="read">
      {{ t("common:actions.retry") }}
    </button>
    <div
      v-else-if="items === null"
      class="flex items-center gap-3 rounded-lg bg-amber-500/10 px-3 py-2"
      data-project-folder-missing
    >
      <p class="flex-1 text-[13px] text-amber-700">{{ t("projects:folder_missing") }}</p>
      <button type="button" :disabled="busy" :class="BUTTON" @click="link(project.folder)">
        {{ t("projects:folder_recreate") }}
      </button>
    </div>
    <p v-else-if="items && !items.length" class="py-6 text-center text-sm text-slate-500">
      {{ t("projects:folder_empty") }}
    </p>
    <div v-else-if="items" class="flex flex-col">
      <button
        v-for="n in items"
        :key="n.path"
        type="button"
        class="h-9 px-3 flex items-center gap-2.5 text-left rounded-lg text-sm text-slate-800 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        :data-project-file="n.name"
        @click="n.type === 'folder' ? p.openProjectFolder(n.path) : p.openProjectFile(n.path)"
      >
        <i
          class="ph text-base"
          :class="
            n.type === 'folder' ? 'ph-folder text-slate-400' : [fileMeta(n.name).icon, fileMeta(n.name).color]
          "
          aria-hidden="true"
        ></i>
        <span class="truncate">{{ n.name }}</span>
      </button>
    </div>
  </template>
</template>
