<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ExternalAccessPage.vue — Users › External access: address of the tools for other applications, and those the accounts authorized. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
const address = computed(() => new URL("/api/mcp-bridge", adm.mainAppUrl || globalThis.location.href).href);
/** How the application made itself known. */
const KINDS: Readonly<Record<string, TextKey>> = {
  dcr: "admin:external.registered",
  cimd: "admin:external.document",
};
</script>

<template>
  <ServicePage>
    <template #first>
      <ConsoleRow :label="t('admin:settings.address')" :hint="t('admin:external.address_help')">
        <CopyText :text="address" />
      </ConsoleRow>
      <ConsoleRow :label="t('admin:external.applications')" :hint="t('admin:external.applications_help')">
        <span v-if="adm.oauthClients?.length === 0" class="adm-unit">{{ t("admin:external.none") }}</span>
        <span
          v-for="client in adm.oauthClients"
          :key="client.client_id"
          class="sv-tag"
          :title="[t(KINDS[client.kind] ?? 'admin:external.manual'), client.client_id].join(' · ')"
        >
          <span>{{
            t("admin:external.application", { name: client.name || client.client_id, count: client.grants })
          }}</span>
          <button
            type="button"
            :title="t('common:actions.remove')"
            :aria-label="t('admin:external.remove', { name: client.name || client.client_id })"
            @click="adm.deleteOauthClient(client)"
          >
            <i class="ph ph-x" aria-hidden="true"></i>
          </button>
        </span>
      </ConsoleRow>
    </template>
  </ServicePage>
</template>
