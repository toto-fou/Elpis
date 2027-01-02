<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SessionsPage.vue — Users › Sessions: how long a sign-in lasts, its cookie, and signing everyone out. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
const encrypted = computed(() => adm.configForm?.security.session.https_only === true);
const when = (seconds: number): string => formatDateTime(seconds * 1000);
</script>

<template>
  <ServicePage>
    <template #last>
      <ConsoleRow :label="t('admin:sessions.cookie')" :hint="t('admin:sessions.cookie_help')">
        <span class="adm-status" :data-state="encrypted ? 'ok' : 'warn'">
          <i class="ph" :class="encrypted ? 'ph-lock-simple' : 'ph-lock-simple-open'" aria-hidden="true"></i>
          {{ t(encrypted ? "admin:sessions.https_only" : "admin:sessions.http_too") }}
        </span>
        <button type="button" class="adm-link" @click="adm.goAdminPage('https')">
          {{ t("admin:nav.pages.https.label") }}
        </button>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:sessions.all')" :hint="t('admin:sessions.sign_out_help')">
        <button
          type="button"
          class="adm-btn adm-btn--danger"
          :disabled="adm.securityBusy"
          @click="adm.revokeAllSessions()"
        >
          <i class="ph ph-sign-out" aria-hidden="true"></i>{{ t("admin:sessions.sign_out") }}
        </button>
        <span v-if="adm.securityOverview?.session_cfg.global_min_ts" class="adm-unit">{{
          t("admin:sessions.last", { date: when(adm.securityOverview.session_cfg.global_min_ts) })
        }}</span>
      </ConsoleRow>
      <ConsoleRow
        v-if="adm.securityOverview?.revoked_users.length"
        :label="t('admin:sessions.signed_out')"
        :hint="t('admin:sessions.signed_out_help')"
      >
        <span
          v-for="account in adm.securityOverview.revoked_users"
          :key="account.user_id"
          class="sv-tag"
          :title="when(account.session_min_ts)"
          ><span>{{ account.username }}</span></span
        >
      </ConsoleRow>
    </template>
  </ServicePage>
</template>
