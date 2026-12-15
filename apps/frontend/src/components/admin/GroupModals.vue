<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/GroupModals.vue — "Transfer" window: sharing with the members of its groups. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
</script>

<template>
  <Transition name="modal">
    <div
      v-if="adm.isShareModalOpen"
      data-a11y-modal
      role="dialog"
      aria-modal="true"
      :aria-label="t('admin:groups.share.aria')"
      class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
      @click.self="adm.isShareModalOpen = false"
    >
      <div class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 p-6 w-full max-w-md">
        <div class="flex justify-between items-center mb-4">
          <h3 class="text-lg font-bold text-slate-800 flex items-center gap-2">
            <div class="w-8 h-8 bg-blue-50 text-blue-600 rounded-lg flex items-center justify-center">
              <i class="ph ph-share-network"></i>
            </div>
            {{ t("admin:groups.share.title") }}
          </h3>
          <button
            class="w-8 h-8 rounded-lg text-slate-400 hover:bg-slate-100 flex items-center justify-center transition-colors"
            @click="adm.isShareModalOpen = false"
          >
            <i class="ph ph-x"></i>
          </button>
        </div>
        <p
          class="text-xs text-slate-500 mb-4 truncate font-mono bg-slate-50 p-3 rounded-lg border border-slate-200"
        >
          {{ t("admin:groups.share.quoted", { title: adm.promptToShare && adm.promptToShare.title }) }}
        </p>
        <div v-if="adm.myGroups && adm.myGroups.length > 0" class="flex flex-wrap gap-1.5 mb-3">
          <span class="text-xs font-semibold text-slate-500 self-center mr-1">{{
            t("admin:groups.share.group")
          }}</span>
          <button
            v-for="g in adm.myGroups"
            :key="g.id"
            :class="
              adm.selectedGroupFilter === g.id
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-blue-50 text-blue-600 border-blue-200'
            "
            class="px-2.5 py-0.5 rounded-full text-[11px] font-semibold border transition-colors"
            @click="adm.selectedGroupFilter = adm.selectedGroupFilter === g.id ? null : g.id"
          >
            {{ g.name }}
          </button>
        </div>
        <div class="mb-3">
          <label
            class="flex items-center gap-2 text-sm font-medium text-slate-700 p-2.5 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-100 transition-colors"
          >
            <input
              v-model="adm.selectAllUsers"
              type="checkbox"
              class="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              @change="adm.toggleSelectAllUsers"
            />
            {{ t("admin:groups.share.select_all") }}
          </label>
        </div>
        <div
          class="max-h-52 overflow-y-auto bg-white border border-slate-200 rounded-lg mb-5 custom-scrollbar"
        >
          <div v-if="adm.filteredShareUsers.length === 0" class="text-center text-xs text-slate-400 py-4">
            {{ t("admin:groups.share.no_member") }}
          </div>
          <template
            v-for="(grp, grpIdx) in adm.groupedShareUsers"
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
                v-model="adm.shareTargetUsers"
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
            @click="adm.isShareModalOpen = false"
          >
            {{ t("common:actions.cancel") }}
          </button>
          <button
            :disabled="adm.shareTargetUsers.length === 0 || adm.shareSending"
            class="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-lg shadow-sm transition-colors"
            @click="adm.confirmShare"
          >
            {{ adm.shareSending ? t("admin:groups.share.sending") : t("admin:groups.share.send") }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>
