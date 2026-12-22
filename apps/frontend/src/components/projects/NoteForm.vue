<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/NoteForm.vue — a note the user adds in a folder: button, then title and details. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from "vue";

import type { MemoryView } from "../../features/settings/memory";
import { t } from "../../platform/i18n";

const props = defineProps<{ memory: MemoryView; folder: string }>();
const open = ref(false);
const title = ref("");
const details = ref("");
const field = useTemplateRef<HTMLInputElement>("field");

async function start(): Promise<void> {
  open.value = true;
  await nextTick();
  field.value?.focus();
}

function close(): void {
  open.value = false;
  title.value = details.value = "";
}

async function save(): Promise<void> {
  if (!title.value.trim() || props.memory.memorySaving) return;
  const text = `${props.folder} / ${title.value.trim()}\n${details.value.trim()}`.trim();
  if (await props.memory.addNote(text)) close();
}
</script>

<template>
  <button
    v-if="!open"
    type="button"
    class="inline-flex items-center gap-1.5 px-2 min-h-7 rounded-md text-xs text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors"
    data-note-add
    @click="start"
  >
    <i class="ph ph-plus" aria-hidden="true"></i> {{ t("projects:note_add") }}
  </button>
  <form v-else class="space-y-1.5" data-note-form @submit.prevent="save" @keydown.esc.stop="close">
    <input
      ref="field"
      v-model="title"
      class="set-input"
      :placeholder="t('projects:note_title')"
      :aria-label="t('projects:note_title')"
    />
    <textarea
      v-model="details"
      rows="3"
      class="set-textarea text-[13px] leading-relaxed"
      :placeholder="t('projects:note_details')"
      :aria-label="t('projects:note_details')"
    ></textarea>
    <div class="flex justify-end gap-2">
      <button
        type="button"
        class="px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 transition-colors"
        @click="close"
      >
        {{ t("common:actions.cancel") }}
      </button>
      <button
        type="submit"
        class="px-3.5 min-h-8 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
        :disabled="!title.trim() || memory.memorySaving"
        data-note-save
      >
        {{ t("common:actions.save") }}
      </button>
    </div>
  </form>
</template>
