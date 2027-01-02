<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/VersionPage.vue — System › Version: what is installed, the command that updates it, the restart of the server. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { says } from "../../features/admin/status";
import { t } from "../../platform/i18n";
import { PRODUCT_VERSION } from "../../platform/version";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const UPGRADE_COMMAND = "./elpis upgrade";
const adm = useAdminDomain();
/** Settings that wait for a restart. */
const waiting = computed(() => adm.restartPending.length);
</script>

<template>
  <ServicePage>
    <template #first>
      <ConsoleRow :label="t('admin:version.installed')">
        <b>{{ PRODUCT_VERSION }}</b>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:version.update')" :hint="t('admin:version.update_help')">
        <CopyText :text="UPGRADE_COMMAND" />
        <span class="adm-unit">{{ t("admin:version.where") }}</span>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:version.server')" :hint="t('admin:general.server.restart.body')">
        <button type="button" class="adm-btn adm-btn--danger" @click="adm.restartServer()">
          <i class="ph ph-power" aria-hidden="true"></i>{{ t("admin:general.server.restart.confirm") }}
        </button>
        <StatusText
          v-if="waiting"
          :status="says(t('admin:shell.restart.pending', { count: waiting }), 'warn')"
        />
      </ConsoleRow>
    </template>
  </ServicePage>
</template>
