<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/MemoryTab.vue — "memory" tab of Settings. -->
<script setup lang="ts">
import MemoryActions from "../MemoryActions.vue";
import MemoryEntries from "../MemoryEntries.vue";
import SwitchRow from "../SwitchRow.vue";
import TabHelp from "../TabHelp.vue";
import { useSettingsDomain } from "../../../features/settings/domain";
import { t } from "../../../platform/i18n";

const settings = useSettingsDomain();
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div class="space-y-5 max-w-2xl">
    <div class="flex items-start justify-between gap-3">
      <TabHelp :title="t('settings:memory.title')">{{ t("settings:memory.help") }}</TabHelp>

      <MemoryActions :memory="settings" />
    </div>

    <div class="bg-slate-50 rounded-xl">
      <SwitchRow
        v-model="settings.settings.memory_enabled"
        class="rounded-xl"
        icon="ph-notebook"
        :label="t('settings:memory.enable')"
        :help="t('settings:memory.enable_help')"
        @change="settings.persistMemoryEnabled()"
      />
    </div>

    <div v-if="settings.userMemoryLoading && !settings.userMemory" class="text-center py-8 text-slate-400">
      <i class="ph ph-spinner-gap animate-spin text-xl" aria-hidden="true"></i>
    </div>
    <div
      v-else-if="settings.userMemoryError"
      class="text-xs text-amber-600 bg-amber-500/10 rounded-lg px-3 py-2"
    >
      {{ settings.userMemoryError }}
    </div>

    <template v-else-if="settings.userMemory">
      <MemoryEntries
        :memory="settings"
        kind="user"
        icon="ph-user-circle"
        :title="t('settings:memory.user_profile')"
      />
      <MemoryEntries :memory="settings" kind="memory" icon="ph-note" :title="t('settings:memory.notes')" />

      <div
        v-if="settings.memorySaveError"
        role="alert"
        data-mem-error
        class="text-xs text-red-600 bg-red-500/10 rounded-lg px-3 py-2"
      >
        {{ settings.memorySaveError }}
      </div>

      <div
        v-if="
          !settings.memoryEditing &&
          (settings.userMemory.user_md.chars ||
            settings.userMemory.memory_md.chars ||
            (settings.userMemory.scopes && settings.userMemory.scopes.length))
        "
        class="border-t border-slate-200 pt-4 flex items-start justify-between gap-3"
      >
        <div class="min-w-0">
          <div class="text-sm font-medium text-slate-700">{{ t("settings:memory.erase.title") }}</div>
          <div class="text-xs text-slate-500">
            {{ t("settings:memory.erase.help") }}
          </div>
        </div>
        <button
          :disabled="settings.userMemoryDeleting"
          class="shrink-0 px-2.5 py-1.5 bg-white border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5"
          @click="settings.deleteUserMemory()"
        >
          <i
            class="ph"
            :class="settings.userMemoryDeleting ? 'ph-spinner-gap animate-spin' : 'ph-trash'"
            aria-hidden="true"
          ></i>
          {{ t("settings:memory.erase.button") }}
        </button>
      </div>
    </template>
  </div>
</template>
