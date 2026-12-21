<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/PromptShareModal.vue — sharing a prompt with the members of the account's groups. -->
<script setup lang="ts">
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";

const st = useSettingsDomain();
</script>

<template>
  <Transition name="modal">
    <div
      v-if="st.isShareModalOpen"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('settings:prompts.share_window.aria')"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="st.isShareModalOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 p-6 w-full max-w-md">
        <div class="flex justify-between items-center mb-4">
          <h3 class="text-lg font-bold text-slate-800 flex items-center gap-2">
            <div class="w-8 h-8 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center">
              <i class="ph ph-share-network"></i>
            </div>
            {{ t("settings:prompts.share_window.title") }}
          </h3>
          <button
            class="w-8 h-8 rounded-lg text-slate-400 hover:bg-slate-100 flex items-center justify-center transition-colors"
            @click="st.isShareModalOpen = false"
          >
            <i class="ph ph-x"></i>
          </button>
        </div>
        <p
          class="text-xs text-slate-500 mb-4 truncate font-mono bg-slate-50 p-3 rounded-lg border border-slate-200"
        >
          {{
            t("settings:prompts.share_window.quoted", { title: st.promptToShare && st.promptToShare.title })
          }}
        </p>
        <div v-if="st.myGroups && st.myGroups.length > 0" class="flex flex-wrap gap-1.5 mb-3">
          <span class="text-xs font-semibold text-slate-500 self-center mr-1">{{
            t("settings:prompts.share_window.group")
          }}</span>
          <button
            v-for="g in st.myGroups"
            :key="g.id"
            :class="
              st.selectedGroupFilter === g.id
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-blue-50 text-blue-600 border-blue-200'
            "
            class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors"
            @click="st.selectedGroupFilter = st.selectedGroupFilter === g.id ? null : g.id"
          >
            {{ g.name }}
          </button>
        </div>
        <div class="mb-3">
          <label
            class="flex items-center gap-2 text-sm font-medium text-slate-700 p-2.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-100 transition-colors"
          >
            <input
              v-model="st.selectAllUsers"
              type="checkbox"
              class="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              @change="st.toggleSelectAllUsers"
            />
            {{ t("settings:prompts.share_window.select_all") }}
          </label>
        </div>
        <div
          class="max-h-52 overflow-y-auto bg-white border border-slate-200 rounded-lg mb-5 custom-scrollbar"
        >
          <div v-if="st.filteredShareUsers.length === 0" class="text-center text-xs text-slate-400 py-4">
            {{ t("settings:prompts.share_window.no_member") }}
          </div>
          <template
            v-for="(grp, grpIdx) in st.groupedShareUsers"
            :key="grp.groupLabel || '__nolabel_' + grpIdx"
          >
            <div
              v-if="grp.groupLabel"
              class="sticky top-0 z-10 px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center gap-1.5"
            >
              <i class="ph ph-users-three text-slate-400 text-xs"></i>
              <span class="text-xs font-semibold text-slate-500">{{ grp.groupLabel }}</span>
              <span class="ml-auto text-[10px] text-slate-300 font-normal">{{ grp.users.length }}</span>
            </div>
            <label
              v-for="u in grp.users"
              :key="u.id"
              class="flex items-center gap-3 px-3 py-2 hover:bg-slate-50 cursor-pointer transition-colors border-b border-slate-50 last:border-0"
            >
              <input
                v-model="st.shareTargetUsers"
                type="checkbox"
                :value="u.id"
                class="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <div
                class="w-6 h-6 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center text-[10px] font-bold shrink-0"
              >
                {{ u.username.substring(0, 2).toUpperCase() }}
              </div>
              <span class="text-sm font-medium text-slate-700">{{ u.username }}</span>
              <span
                v-if="u.ext_username"
                class="text-xs text-slate-400 truncate"
                data-testid="identite-externe"
                >{{ u.ext_username
                }}<template v-if="u.provider_label"> · {{ u.provider_label }}</template></span
              >
            </label>
          </template>
        </div>
        <div class="flex justify-end gap-2">
          <button
            class="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
            @click="st.isShareModalOpen = false"
          >
            {{ t("common:actions.cancel") }}
          </button>
          <button
            :disabled="st.shareTargetUsers.length === 0 || st.shareSending"
            class="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg shadow-sm transition-colors"
            @click="st.confirmShare"
          >
            {{
              st.shareSending
                ? t("settings:prompts.share_window.sending")
                : t("settings:prompts.share_window.send")
            }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
