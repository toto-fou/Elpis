<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleHeader.vue — page header of the console. -->
<script setup lang="ts">
import { computed } from "vue";

import { expandedGroupLabel } from "../../features/admin/tree";
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const parent = computed(() => expandedGroupLabel(adm.adminPage.id));
</script>

<template>
  <header class="adm-page-head">
    <div class="adm-col adm-page-head__in" :class="{ 'adm-col--wide': adm.adminPage.wide }">
      <button
        type="button"
        class="lg:hidden adm-btn adm-btn--icon -ml-2"
        :title="t('admin:shell.header.toggle_sidebar')"
        :aria-label="t('admin:shell.header.toggle_sidebar')"
        @click="adm.showSidebar = !adm.showSidebar"
      >
        <i class="ph ph-list text-lg" aria-hidden="true"></i>
      </button>
      <div class="adm-page-head__titles">
        <div v-if="parent && parent !== t(adm.adminPage.labelKey)" class="adm-page-head__parent">
          {{ parent }}
        </div>
        <h1
          :ref="
            (el) => {
              adm.adminH1 = el as typeof adm.adminH1;
            }
          "
          tabindex="-1"
          class="adm-page-head__title"
        >
          {{ t(adm.adminPage.labelKey) }}
        </h1>
      </div>

      <div class="adm-page-head__side">
        <template v-if="adm.adminTab === 'accounts'">
          <div class="relative">
            <i
              class="ph ph-magnifying-glass absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm"
              aria-hidden="true"
            ></i>
            <input
              v-model="adm.usersSearch"
              :placeholder="t('admin:shell.header.accounts_placeholder')"
              :aria-label="t('admin:shell.header.accounts_filter')"
              class="set-input w-56 pl-8"
            />
          </div>
          <button
            type="button"
            :title="t('admin:shell.header.reload_list')"
            :aria-label="t('admin:shell.header.reload_list')"
            class="adm-btn adm-btn--icon"
            @click="adm.loadUsers(true)"
          >
            <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
          </button>
          <button type="button" class="adm-btn adm-btn--primary" @click="adm.showNewUserModal = true">
            <i class="ph ph-user-plus text-base" aria-hidden="true"></i>
            {{ t("admin:shell.header.create_account") }}
          </button>
        </template>

        <template v-else-if="adm.adminTab === 'overview'">
          <span v-if="adm.overviewAge" class="adm-page-head__meta" aria-live="off">{{
            t("admin:shell.header.updated", { age: adm.overviewAge })
          }}</span>
          <button
            type="button"
            class="adm-btn adm-btn--icon"
            :disabled="adm.overviewLoading"
            :title="t('admin:shell.header.refresh')"
            :aria-label="t('admin:shell.header.refresh')"
            @click="adm.loadOverview(adm.adminIsAdmin)"
          >
            <i
              class="ph ph-arrow-clockwise"
              :class="adm.overviewLoading ? 'animate-spin' : ''"
              aria-hidden="true"
            ></i>
          </button>
        </template>

        <template v-else-if="adm.adminTab === 'prompts'">
          <button
            type="button"
            :disabled="adm.promptsLoading"
            class="adm-btn adm-btn--quiet"
            @click="adm.loadSystemPrompts()"
          >
            <i
              class="ph ph-arrow-clockwise"
              :class="adm.promptsLoading ? 'animate-spin' : ''"
              aria-hidden="true"
            ></i>
            {{ t("admin:shell.header.reload") }}
          </button>
        </template>
      </div>
    </div>
  </header>
</template>
