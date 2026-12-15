<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/tabs/MemoryTab.vue — "memory" tab of Settings. -->
<script setup lang="ts">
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

      <div class="shrink-0 flex items-center gap-2">
        <template v-if="!settings.memoryEditing">
          <button
            :disabled="settings.userMemoryLoading"
            :aria-label="t('settings:memory.refresh_label')"
            class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
            @click="settings.loadUserMemory()"
          >
            <i
              class="ph ph-arrow-clockwise"
              :class="settings.userMemoryLoading ? 'animate-spin' : ''"
              aria-hidden="true"
            ></i>
            {{ t("settings:memory.refresh") }}
          </button>
          <button
            v-if="settings.userMemory"
            data-mem-edit
            :aria-label="t('settings:memory.edit_label')"
            class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
            @click="settings.startMemoryEdit()"
          >
            <i class="ph ph-pencil-simple" aria-hidden="true"></i> {{ t("settings:memory.edit") }}
          </button>
        </template>
        <template v-else>
          <button
            :disabled="settings.memorySaving"
            data-mem-cancel
            class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md text-xs font-medium text-slate-600 transition-colors"
            @click="settings.cancelMemoryEdit()"
          >
            {{ t("common:actions.cancel") }}
          </button>
          <button
            :disabled="settings.memorySaving || settings.memoryOverLimit"
            data-mem-save
            class="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md text-xs font-medium text-white transition-colors inline-flex items-center gap-1.5"
            @click="settings.saveMemoryEdit()"
          >
            <i
              class="ph"
              :class="settings.memorySaving ? 'ph-spinner-gap animate-spin' : 'ph-check'"
              aria-hidden="true"
            ></i>
            {{ t("common:actions.save") }}
          </button>
        </template>
      </div>
    </div>

    <div class="bg-slate-50 rounded-xl">
      <label class="set-row cursor-pointer hover:bg-white/60 transition-colors rounded-xl">
        <i class="ph ph-notebook text-slate-400 text-lg w-5"></i>
        <div class="flex-1 min-w-0">
          <div class="text-sm text-slate-800">{{ t("settings:memory.enable") }}</div>
          <div class="text-xs text-slate-500">
            {{ t("settings:memory.enable_help") }}
          </div>
        </div>
        <div class="relative inline-flex items-center shrink-0">
          <input
            v-model="settings.settings.memory_enabled"
            type="checkbox"
            class="sr-only peer"
            @change="settings.persistMemoryEnabled()"
          />
          <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
        </div>
      </label>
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
      <div>
        <div class="flex items-center justify-between mb-1.5">
          <div class="text-sm font-medium text-slate-700 flex items-center gap-2">
            <i class="ph ph-user-circle text-slate-400" aria-hidden="true"></i>
            {{ t("settings:memory.user_profile") }}
          </div>
          <span
            class="text-xs font-mono tabular-nums"
            data-mem-count-user
            :class="settings.memoryOver('user') ? 'text-red-500 font-semibold' : 'text-slate-400'"
            >{{
              settings.memoryEditing ? settings.memoryDraftChars("user") : settings.userMemory.user_md.chars
            }}
            / {{ settings.userMemory.user_md.limit }}</span
          >
        </div>
        <template v-if="!settings.memoryEditing">
          <div
            v-if="settings.userMemory.user_md.entries && settings.userMemory.user_md.entries.length"
            class="space-y-1.5"
          >
            <div
              v-for="(e, i) in settings.userMemory.user_md.entries"
              :key="'u' + i"
              class="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
            >
              <div
                class="text-[13px] text-slate-700 leading-relaxed whitespace-pre-wrap break-words"
                data-mem-text
              >
                {{ e }}
              </div>
              <div v-if="settings.memoryOrigin('user', i)" class="mem-origin" data-mem-origin>
                {{ settings.memoryOrigin("user", i)?.date }} ·
                <button
                  v-if="settings.memoryOrigin('user', i)?.canOpen"
                  type="button"
                  class="mem-origin-link"
                  :title="t('settings:memory.open_chat', { label: settings.memoryOrigin('user', i)?.label })"
                  @click="settings.openMemoryOrigin('user', i)"
                >
                  {{ settings.memoryOrigin("user", i)?.label }}
                </button>
                <span v-else>{{ settings.memoryOrigin("user", i)?.label }}</span>
              </div>
            </div>
          </div>
          <div v-else class="text-xs text-slate-400 italic px-1 py-1.5">{{ t("settings:memory.empty") }}</div>
        </template>
        <div v-else class="space-y-1.5">
          <div v-for="(e, i) in settings.memoryDraft.user" :key="'du' + i" class="flex items-start gap-1.5">
            <textarea
              v-model="settings.memoryDraft.user[i]"
              rows="2"
              data-mem-entry-user
              :aria-label="t('settings:memory.profile_entry')"
              class="set-textarea mem-entry-input text-[13px] leading-relaxed"
            ></textarea>
            <button
              :aria-label="t('settings:memory.delete_entry')"
              class="shrink-0 mt-1 w-7 h-7 flex items-center justify-center bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 rounded-md transition-colors"
              @click="settings.removeMemoryEntry('user', i)"
            >
              <i class="ph ph-trash text-xs" aria-hidden="true"></i>
            </button>
          </div>
          <button
            data-mem-add-user
            class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
            @click="settings.addMemoryEntry('user')"
          >
            <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
          </button>
        </div>
      </div>

      <div>
        <div class="flex items-center justify-between mb-1.5">
          <div class="text-sm font-medium text-slate-700 flex items-center gap-2">
            <i class="ph ph-note text-slate-400" aria-hidden="true"></i> {{ t("settings:memory.notes") }}
          </div>
          <span
            class="text-xs font-mono tabular-nums"
            data-mem-count-memory
            :class="settings.memoryOver('memory') ? 'text-red-500 font-semibold' : 'text-slate-400'"
            >{{
              settings.memoryEditing
                ? settings.memoryDraftChars("memory")
                : settings.userMemory.memory_md.chars
            }}
            / {{ settings.userMemory.memory_md.limit }}</span
          >
        </div>
        <template v-if="!settings.memoryEditing">
          <div
            v-if="settings.userMemory.memory_md.entries && settings.userMemory.memory_md.entries.length"
            class="space-y-1.5"
          >
            <div
              v-for="(e, i) in settings.userMemory.memory_md.entries"
              :key="'m' + i"
              class="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2"
            >
              <div
                class="text-[13px] text-slate-700 leading-relaxed whitespace-pre-wrap break-words"
                data-mem-text
              >
                {{ e }}
              </div>
              <div v-if="settings.memoryOrigin('memory', i)" class="mem-origin" data-mem-origin>
                {{ settings.memoryOrigin("memory", i)?.date }} ·
                <button
                  v-if="settings.memoryOrigin('memory', i)?.canOpen"
                  type="button"
                  class="mem-origin-link"
                  :title="
                    t('settings:memory.open_chat', { label: settings.memoryOrigin('memory', i)?.label })
                  "
                  @click="settings.openMemoryOrigin('memory', i)"
                >
                  {{ settings.memoryOrigin("memory", i)?.label }}
                </button>
                <span v-else>{{ settings.memoryOrigin("memory", i)?.label }}</span>
              </div>
            </div>
          </div>
          <div v-else class="text-xs text-slate-400 italic px-1 py-1.5">{{ t("settings:memory.empty") }}</div>
        </template>
        <div v-else class="space-y-1.5">
          <div v-for="(e, i) in settings.memoryDraft.memory" :key="'dm' + i" class="flex items-start gap-1.5">
            <textarea
              v-model="settings.memoryDraft.memory[i]"
              rows="2"
              data-mem-entry-memory
              :aria-label="t('settings:memory.notes_entry')"
              class="set-textarea mem-entry-input text-[13px] leading-relaxed"
            ></textarea>
            <button
              :aria-label="t('settings:memory.delete_entry')"
              class="shrink-0 mt-1 w-7 h-7 flex items-center justify-center bg-white border border-slate-200 hover:bg-red-50 hover:border-red-200 hover:text-red-600 text-slate-500 rounded-md transition-colors"
              @click="settings.removeMemoryEntry('memory', i)"
            >
              <i class="ph ph-trash text-xs" aria-hidden="true"></i>
            </button>
          </div>
          <button
            data-mem-add-memory
            class="px-2.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 rounded-md text-xs font-medium text-slate-600 transition-colors inline-flex items-center gap-1.5"
            @click="settings.addMemoryEntry('memory')"
          >
            <i class="ph ph-plus" aria-hidden="true"></i> {{ t("common:actions.add") }}
          </button>
        </div>
      </div>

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
