<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/NoteForm.vue — a note the user adds in a folder: button, then title and details, kept until saved or cancelled. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from "vue";

import type { MemoryView } from "../../features/settings/memory";
import { t } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";

const props = defineProps<{ memory: MemoryView; folder: string }>();
/** Note being typed; absent: the button alone. */
const draft = ref<ReturnType<MemoryView["noteDraft"]>>();
const busy = ref(false);
const field = useTemplateRef<HTMLInputElement>("field");

async function start(): Promise<void> {
  draft.value = props.memory.noteDraft(props.folder);
  await nextTick();
  field.value?.focus();
}

/** Escape: what is typed is there when the form opens again. */
const hide = (): void => void (draft.value = undefined);
useLayer(() => !!draft.value, hide);

function discard(): void {
  hide();
  props.memory.dropNoteDraft(props.folder);
}

async function save(): Promise<void> {
  const note = draft.value;
  if (!note?.title.trim() || busy.value) return;
  busy.value = true;
  if (await props.memory.addNote(`${props.folder} / ${note.title.trim()}\n${note.details.trim()}`.trim()))
    discard();
  busy.value = false;
}
</script>

<template>
  <button
    v-if="!draft"
    type="button"
    class="inline-flex items-center gap-1.5 px-2 min-h-7 rounded-md text-xs text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors"
    data-note-add
    @click="start"
  >
    <i class="ph ph-plus" aria-hidden="true"></i> {{ t("projects:note_add") }}
  </button>
  <form v-else class="space-y-1.5" data-note-form @submit.prevent="save">
    <input
      ref="field"
      v-model="draft.title"
      class="set-input"
      :placeholder="t('projects:note_title')"
      :aria-label="t('projects:note_title')"
    />
    <textarea
      v-model="draft.details"
      rows="3"
      class="set-textarea text-[13px] leading-relaxed"
      :placeholder="t('projects:note_details')"
      :aria-label="t('projects:note_details')"
    ></textarea>
    <div class="flex justify-end gap-2">
      <button
        type="button"
        class="px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 transition-colors"
        @click="discard"
      >
        {{ t("common:actions.cancel") }}
      </button>
      <button
        type="submit"
        class="px-3.5 min-h-8 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700 disabled:opacity-50 transition-colors"
        :disabled="!draft.title.trim() || busy"
        data-note-save
      >
        {{ t("common:actions.save") }}
      </button>
    </div>
  </form>
</template>
