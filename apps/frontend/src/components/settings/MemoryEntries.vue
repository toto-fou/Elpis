<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/MemoryEntries.vue — one store of a memory: its notes with their origin, or the draft being edited. -->
<script setup lang="ts">
import { computed } from "vue";

import type { MemoryKind, MemoryView } from "../../features/settings/memory";
import { t } from "../../platform/i18n";

const props = defineProps<{ memory: MemoryView; kind: MemoryKind; icon: string; title: string }>();
const file = computed(() => props.memory.userMemory?.[props.kind === "user" ? "user_md" : "memory_md"]);
</script>

<template>
  <div v-if="file">
    <div class="flex items-center justify-between mb-1.5">
      <div class="text-sm font-medium text-slate-700 flex items-center gap-2">
        <i class="ph text-slate-400" :class="icon" aria-hidden="true"></i>
        {{ title }}
      </div>
      <span
        class="text-xs font-mono tabular-nums"
        v-bind="{ [`data-mem-count-${kind}`]: '' }"
        :class="memory.memoryOver(kind) ? 'text-red-500 font-semibold' : 'text-slate-400'"
        >{{ memory.memoryEditing ? memory.memoryDraftChars(kind) : file.chars }} / {{ file.limit }}</span
      >
    </div>
    <template v-if="!memory.memoryEditing">
      <div v-if="file.entries && file.entries.length" class="space-y-1.5">
        <div
          v-for="(e, i) in file.entries"
          :key="'u' + i"
          class="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
        >
          <div
            class="text-[13px] text-slate-700 leading-relaxed whitespace-pre-wrap break-words"
            data-mem-text
          >
            {{ e }}
          </div>
          <div v-if="memory.memoryOrigin(kind, i)" class="mem-origin" data-mem-origin>
            {{ memory.memoryOrigin(kind, i)?.date }} ·
            <button
              v-if="memory.memoryOrigin(kind, i)?.canOpen"
              type="button"
              class="mem-origin-link"
              :title="t('settings:memory.open_chat', { label: memory.memoryOrigin(kind, i)?.label })"
              @click="memory.openMemoryOrigin(kind, i)"
            >
              {{ memory.memoryOrigin(kind, i)?.label }}
            </button>
            <span v-else>{{ memory.memoryOrigin(kind, i)?.label }}</span>
          </div>
        </div>
      </div>
      <div v-else class="text-xs text-slate-400 italic px-1 py-1.5">{{ t("settings:memory.empty") }}</div>
    </template>
    <div v-else class="space-y-1.5">
      <div v-for="(e, i) in memory.memoryDraft[kind]" :key="'du' + i" class="flex items-start gap-1.5">
        <textarea
          :value="e"
          rows="2"
          v-bind="{ [`data-mem-entry-${kind}`]: '' }"
          :aria-label="t(kind === 'user' ? 'settings:memory.profile_entry' : 'settings:memory.notes_entry')"
          class="set-textarea mem-entry-input text-[13px] leading-relaxed"
          @input="memory.editMemoryEntry(kind, i, ($event.target as HTMLTextAreaElement).value)"
        ></textarea>
        <button
          :aria-label="t('settings:memory.delete_entry')"
          class="shrink-0 mt-1 w-7 h-7 flex items-center justify-center bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 rounded-md transition-colors"
          @click="memory.removeMemoryEntry(kind, i)"
        >
          <i class="ph ph-trash text-xs" aria-hidden="true"></i>
        </button>
      </div>
      <button
        v-bind="{ [`data-mem-add-${kind}`]: '' }"
        class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
        @click="memory.addMemoryEntry(kind)"
      >
        <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
      </button>
    </div>
  </div>
</template>
