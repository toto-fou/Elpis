<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/ArchivesTab.vue — "archives" tab of Settings. -->
<script setup lang="ts">
import { useSettingsDomain } from "../../../features/settings/domain";
import { formatDateTime } from "../../../platform/format";
import { t } from "../../../platform/i18n";
import { chatTitle } from "../../../utils/chat-title";

const settings = useSettingsDomain();
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-4 max-w-2xl">
    <div class="flex items-center justify-between">
      <div>
        <h3 class="text-base font-semibold text-slate-800 mb-0.5">{{ t("settings:archives.title") }}</h3>
        <p class="text-xs text-slate-500">
          {{ t("settings:archives.count", { count: settings.archivesList.length }) }}
        </p>
      </div>
      <div class="flex gap-1.5">
        <button
          v-if="settings.archivesList.length > 0"
          class="text-xs px-2 py-1 rounded-md transition-colors"
          :class="settings.archiveSelectMode ? 'text-white bg-blue-600' : 'text-slate-500 hover:bg-slate-100'"
          @click="
            settings.archiveSelectMode = !settings.archiveSelectMode;
            settings.archiveSelected = [];
          "
        >
          <i class="ph" :class="settings.archiveSelectMode ? 'ph-x' : 'ph-check-square'"></i>
          {{ settings.archiveSelectMode ? t("common:actions.cancel") : t("settings:archives.select") }}
        </button>
        <button
          v-if="settings.archiveSelectMode && settings.archiveSelected.length > 0"
          class="text-xs text-slate-600 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-md transition-colors"
          :title="t('settings:archives.restore_selection')"
          :aria-label="t('settings:archives.restore_selection')"
          @click="settings.unarchiveSelectedArchives"
        >
          <i class="ph ph-arrow-u-up-left" aria-hidden="true"></i>
          {{ t("settings:archives.restore_count", { count: settings.archiveSelected.length }) }}
        </button>
        <button
          v-if="settings.archiveSelectMode && settings.archiveSelected.length > 0"
          class="text-xs text-red-600 bg-red-50 hover:bg-red-100 px-2 py-1 rounded-md transition-colors"
          :title="t('settings:archives.delete_selection')"
          :aria-label="t('settings:archives.delete_selection')"
          @click="settings.deleteSelectedArchives"
        >
          <i class="ph ph-trash" aria-hidden="true"></i>
          {{ t("settings:archives.delete_count", { count: settings.archiveSelected.length }) }}
        </button>
        <button
          :aria-label="t('settings:archives.refresh')"
          class="text-xs text-slate-500 hover:text-slate-700 px-2 py-1 rounded-md hover:bg-slate-100 transition-colors"
          @click="settings.loadArchives"
        >
          <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
        </button>
      </div>
    </div>
    <div v-if="settings.archivesList.length === 0" class="text-center p-10 bg-slate-50 rounded-xl">
      <i class="ph ph-archive text-3xl text-slate-300 block mb-2"></i>
      <p class="text-sm text-slate-500">{{ t("settings:archives.none") }}</p>
    </div>
    <div v-else class="space-y-1.5">
      <div
        v-for="c in settings.archivesList"
        :key="c.id"
        class="bg-slate-50 hover:bg-white border rounded-lg p-3 flex items-center gap-3 group transition-colors"
        :class="
          settings.archiveSelected.includes(c.id)
            ? 'border-blue-300 bg-blue-50/50'
            : 'border-transparent hover:border-slate-200'
        "
      >
        <div
          v-if="settings.archiveSelectMode"
          class="shrink-0 cursor-pointer"
          @click="settings.toggleArchiveSelect(c.id)"
        >
          <div
            class="w-5 h-5 rounded border flex items-center justify-center transition-colors"
            :class="
              settings.archiveSelected.includes(c.id)
                ? 'bg-blue-600 border-blue-600'
                : 'border-slate-300 hover:border-blue-400'
            "
          >
            <i v-if="settings.archiveSelected.includes(c.id)" class="ph ph-check text-white text-xs"></i>
          </div>
        </div>
        <div class="min-w-0 flex-1">
          <div class="font-medium text-slate-800 text-sm truncate">{{ chatTitle(c.title) }}</div>
          <div class="text-xs text-slate-500 mt-0.5">
            {{ formatDateTime(c.updated_at * 1000) }}
          </div>
        </div>
        <div
          v-if="!settings.archiveSelectMode"
          class="flex gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
        >
          <button
            :title="t('settings:archives.restore')"
            :aria-label="t('settings:archives.restore_chat')"
            class="w-7 h-7 flex items-center justify-center bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 rounded-md text-xs transition-colors"
            @click="settings.restoreArchive(c.id)"
          >
            <i class="ph ph-arrow-u-up-left" aria-hidden="true"></i>
          </button>
          <button
            :title="t('common:actions.delete')"
            :aria-label="t('settings:archives.delete_chat')"
            class="w-7 h-7 flex items-center justify-center bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 rounded-md text-xs transition-colors"
            @click="settings.deleteArchive(c.id, chatTitle(c.title))"
          >
            <i class="ph ph-trash" aria-hidden="true"></i>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
