<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectMemory.vue — what the assistant remembers of a project: read, corrected, erased. -->
<script setup lang="ts">
import type { Project } from "@elpis/contracts";
import { nextTick } from "vue";

import { useDomain } from "../../features/chat/page/domains";
import { PROJECTS_KEY } from "../../features/projects/projects";
import { t } from "../../platform/i18n";
import MemoryActions from "../settings/MemoryActions.vue";
import MemoryEntries from "../settings/MemoryEntries.vue";
import ProjectNotes from "./ProjectNotes.vue";

const props = defineProps<{ project: Project }>();
const p = useDomain(PROJECTS_KEY);
const memory = p.projectMemory(props.project.id);
if (!memory.memoryEditing) void memory.loadUserMemory();

/** The dialog leaves first: the settings open under it otherwise. */
async function openSettings(): Promise<void> {
  p.openProject = null;
  await nextTick();
  p.openSettingsTab("memory");
}
</script>

<template>
  <div
    v-if="!p.settings.memory_enabled"
    class="flex items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2"
    data-project-memory-off
  >
    <p class="flex-1 text-[13px] text-slate-600">{{ t("projects:memory_off") }}</p>
    <button
      type="button"
      class="px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 transition-colors"
      @click="openSettings"
    >
      {{ t("projects:memory_open_settings") }}
    </button>
  </div>
  <div class="flex items-start gap-3">
    <p class="flex-1 text-[13px] text-slate-500">{{ t("projects:memory_help") }}</p>
    <MemoryActions :memory="memory" />
  </div>
  <p v-if="memory.userMemoryError || memory.memorySaveError" role="alert" class="text-xs text-red-600">
    {{ memory.userMemoryError || memory.memorySaveError }}
  </p>
  <template v-if="memory.memoryEditing">
    <p class="text-xs text-slate-500">{{ t("projects:notes_edit_help") }}</p>
    <MemoryEntries :memory="memory" kind="memory" icon="ph-note" :title="t('settings:memory.notes')" />
  </template>
  <div v-else-if="memory.userMemory"><ProjectNotes :memory="memory" /></div>
</template>
