<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/MemoryActions.vue — refresh, edit, cancel and save of a memory. -->
<script setup lang="ts">
import type { MemoryView } from "../../features/settings/memory";
import { t } from "../../platform/i18n";

defineProps<{ memory: MemoryView }>();
</script>

<template>
  <div class="shrink-0 flex items-center gap-2">
    <template v-if="!memory.memoryEditing">
      <button
        :disabled="memory.userMemoryLoading"
        :aria-label="t('settings:memory.refresh_label')"
        class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
        @click="memory.loadUserMemory()"
      >
        <i
          class="ph ph-arrow-clockwise"
          :class="memory.userMemoryLoading ? 'animate-spin' : ''"
          aria-hidden="true"
        ></i>
        {{ t("settings:memory.refresh") }}
      </button>
      <button
        v-if="memory.userMemory"
        data-mem-edit
        :disabled="memory.userMemoryLoading"
        :aria-label="t('settings:memory.edit_label')"
        class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
        @click="memory.startMemoryEdit()"
      >
        <i class="ph ph-pencil-simple" aria-hidden="true"></i> {{ t("settings:memory.edit") }}
      </button>
    </template>
    <template v-else>
      <button
        :disabled="memory.memorySaving"
        data-mem-cancel
        class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md text-xs font-medium text-slate-600 transition-colors"
        @click="memory.cancelMemoryEdit()"
      >
        {{ t("common:actions.cancel") }}
      </button>
      <button
        :disabled="memory.memorySaving || memory.memoryOverLimit"
        data-mem-save
        class="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md text-xs font-medium text-white transition-colors inline-flex items-center gap-1.5"
        @click="memory.saveMemoryEdit()"
      >
        <i
          class="ph"
          :class="memory.memorySaving ? 'ph-spinner-gap animate-spin' : 'ph-check'"
          aria-hidden="true"
        ></i>
        {{ t("common:actions.save") }}
      </button>
    </template>
  </div>
</template>
