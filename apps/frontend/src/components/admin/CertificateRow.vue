<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/CertificateRow.vue — row of the certificate: until when it is valid and who signed it or, without HTTPS, what turns it on. -->
<script setup lang="ts">
import type { HttpsStatusResponse } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { httpsState, silentPorts } from "../../features/admin/services";
import { says } from "../../features/admin/status";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import StatusText from "./StatusText.vue";

const CADDY_INSTALL_COMMAND = "sudo deploy/caddy/install_caddy.sh";

const props = defineProps<{ status: HttpsStatusResponse }>();
const adm = useAdminDomain();
const missing = computed(() => silentPorts(props.status).length > 0);
const certificate = computed(() =>
  props.status.enabled || missing.value ? httpsState(props.status) : says(t("admin:https.caddy_ready"), "ok"),
);
</script>

<template>
  <ConsoleRow :label="t('admin:https.certificate')" :hint="t('admin:security.https.help')">
    <StatusText :status="certificate" />
    <span v-if="status.certificate?.issuer" class="adm-unit">{{
      t("admin:https.signed_by", { name: status.certificate.issuer })
    }}</span>
    <button
      v-if="!status.enabled"
      type="button"
      class="adm-btn adm-btn--primary"
      :title="t('admin:security.https.toggle_help')"
      :disabled="adm.httpsBusy || missing"
      @click="adm.toggleHttps()"
    >
      {{ t("admin:security.https.enable_confirm") }}
    </button>
    <p v-if="missing" class="sv-line">
      <i18next :translation="t('admin:security.https.caddy_missing')">
        <template #command><CopyText :text="CADDY_INSTALL_COMMAND" /></template>
      </i18next>
    </p>
  </ConsoleRow>
  <p v-if="adm.httpsRedirectUrl" class="sv-note" role="status">
    <i class="ph ph-spinner-gap animate-spin" aria-hidden="true"></i>
    <span>
      <i18next :translation="t('admin:security.https.redirecting')">
        <template #url
          ><code>{{ adm.httpsRedirectUrl }}</code></template
        >
      </i18next>
    </span>
  </p>
</template>
