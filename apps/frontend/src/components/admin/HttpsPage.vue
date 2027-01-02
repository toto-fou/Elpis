<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/HttpsPage.vue — System › HTTPS: the certificate and the addresses or, without it, what it takes to turn it on and who reaches the application. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { says } from "../../features/admin/status";
import { t } from "../../platform/i18n";
import ChoiceList from "./ChoiceList.vue";
import CertificateRow from "./CertificateRow.vue";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const adm = useAdminDomain();
const status = computed(() => adm.httpsStatus);
const addresses = computed(() =>
  Object.values(status.value?.urls ?? {}).filter((url): url is string => typeof url === "string"),
);
const listen = computed(() => [
  {
    value: "local",
    text: t("admin:https.this_server"),
    locked: status.value?.client_local ? "" : t("admin:security.https.listen_here_help"),
  },
  { value: "lan", text: t("admin:https.network") },
]);
/** System accounts the services run under. */
const accounts = computed(() => {
  switch (status.value?.service_accounts) {
    case undefined:
      return says(t("admin:security.accounts.no_units"), "off");
    case "separes":
      return says(t("admin:security.accounts.separate"), "ok");
    default:
      return says(t("admin:security.accounts.single"), "warn");
  }
});
</script>

<template>
  <ServicePage>
    <template v-if="status" #first>
      <CertificateRow :status="status" />
      <ConsoleRow v-if="status.enabled" :label="t('admin:settings.address')">
        <CopyText v-for="url in addresses" :key="url" :text="url" />
      </ConsoleRow>
      <ConsoleRow
        v-else
        :label="t('admin:security.https.listen')"
        :hint="t('admin:security.https.listen_help')"
        for="https-listen"
      >
        <ChoiceList
          id="https-listen"
          :model-value="status.listen"
          :options="listen"
          @update:model-value="adm.setListen($event)"
        />
      </ConsoleRow>
      <ConsoleRow :label="t('admin:security.https.services')" :hint="t('admin:security.https.services_help')">
        <StatusText :status="accounts" />
        <p v-if="accounts.sign === 'warn'" class="sv-line">
          {{ t("admin:security.accounts.single_detail") }}
        </p>
      </ConsoleRow>
      <div v-if="status.enabled" class="sv-foot">
        <button
          type="button"
          class="adm-btn adm-btn--danger-quiet"
          :title="`${t('admin:security.https.toggle_help')} ${t('admin:security.https.toggle_help_cookie')}`"
          :disabled="adm.httpsBusy"
          @click="adm.toggleHttps()"
        >
          <i class="ph ph-lock-simple-open" aria-hidden="true"></i>{{ t("admin:https.disable") }}
        </button>
      </div>
    </template>
  </ServicePage>
</template>
