<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/projects/ProjectNotes.vue — notes of a project by folder: titles, opened one by one, a note added in its folder. -->
<script setup lang="ts">
import { folderKey, NOTE_FOLDERS, noteParts, standardFolder } from "@elpis/common/note-head";
import type { NoteFolder, NoteParts } from "@elpis/common/note-head";
import { computed } from "vue";

import type { MemoryView } from "../../features/settings/memory";
import { t } from "../../platform/i18n";
import MemoryOrigin from "../settings/MemoryOrigin.vue";
import NoteForm from "./NoteForm.vue";

const props = defineProps<{ memory: MemoryView }>();
const entries = computed(() => props.memory.userMemory?.memory_md.entries ?? []);
const names = computed<Record<NoteFolder, string>>(() => ({
  Decisions: t("projects:note_folders.decisions"),
  Rules: t("projects:note_folders.rules"),
  Architecture: t("projects:note_folders.architecture"),
  Environment: t("projects:note_folders.environment"),
  Procedures: t("projects:note_folders.procedures"),
  Incidents: t("projects:note_folders.incidents"),
  Domain: t("projects:note_folders.domain"),
}));

interface Folder {
  /** As stored in a note; `""`: the notes without folder. */
  readonly folder: string;
  readonly name: string;
  readonly rank: number;
  readonly notes: (NoteParts & { index: number })[];
}

function emptyFolder(folder: string): Folder {
  const standard = standardFolder(folder);
  return standard
    ? { folder: standard, name: names.value[standard], rank: NOTE_FOLDERS.indexOf(standard), notes: [] }
    : { folder, name: folder, rank: NOTE_FOLDERS.length + (folder ? 0 : 1), notes: [] };
}

/** The folders of every project in their order, even empty, the user's, then the notes without one; in a folder, the important ones first, then the latest. */
const folders = computed(() => {
  const out = new Map(NOTE_FOLDERS.map((name) => [folderKey(name), emptyFolder(name)]));
  entries.value.forEach((text, index) => {
    const note = { ...noteParts(text), index };
    const key = folderKey(note.folder);
    const folder = out.get(key) ?? emptyFolder(note.folder);
    folder.notes.push(note);
    out.set(key, folder);
  });
  for (const f of out.values())
    f.notes.sort((a, b) => Number(b.important) - Number(a.important) || b.index - a.index);
  return [...out.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
});
</script>

<template>
  <details v-for="f in folders" :key="f.name" class="project-notes" data-project-notes-folder>
    <summary class="flex items-center gap-2 py-1.5 cursor-pointer text-sm font-medium text-slate-700">
      <i class="ph ph-caret-right project-notes-caret text-xs text-slate-400" aria-hidden="true"></i>
      <i class="ph ph-folder text-slate-400" aria-hidden="true"></i>
      <span class="min-w-0 truncate">{{ f.name || t("projects:notes_unfiled") }}</span>
      <span class="text-xs font-normal text-slate-400 tabular-nums">{{ f.notes.length }}</span>
    </summary>
    <div class="space-y-1.5 pl-5 pb-2">
      <details
        v-for="n in f.notes"
        :key="memory.userMemory?.memory_md.entry_ids[n.index] ?? n.index"
        class="project-notes bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
        data-project-note
      >
        <summary class="flex items-center gap-2 cursor-pointer text-[13px] text-slate-700">
          <i class="ph ph-caret-right project-notes-caret text-xs text-slate-400" aria-hidden="true"></i>
          <span class="min-w-0 break-words">{{ n.title }}</span>
          <span
            v-if="n.important"
            class="shrink-0 px-1.5 rounded border border-slate-200 text-[11px] text-slate-500"
            >{{ t("projects:note_important") }}</span
          >
        </summary>
        <div class="pl-5 pt-1">
          <p
            v-if="n.body"
            class="text-[13px] text-slate-700 leading-relaxed whitespace-pre-wrap break-words"
            data-mem-text
          >
            {{ n.body }}
          </p>
          <p v-if="n.keywords" class="text-[11px] text-slate-400 break-words">{{ n.keywords }}</p>
          <MemoryOrigin :memory="memory" kind="memory" :index="n.index" />
        </div>
      </details>
      <NoteForm v-if="f.folder" :memory="memory" :folder="f.folder" />
    </div>
  </details>
</template>
