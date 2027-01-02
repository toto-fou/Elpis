<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SecretsPage.vue — System › Secrets: keys of the instance (engines, tool servers, images), to replace or delete. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { provideSecrets } from "../../features/secrets/manager";
import { t } from "../../platform/i18n";
import SecretsTable from "../secrets/SecretsTable.vue";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
provideSecrets(adm.secretsInstance);
</script>

<template>
  <ServicePage :heading="t('admin:secrets.title')">
    <template #first>
      <div class="elpis-secrets-carte py-2"><SecretsTable /></div>
    </template>
  </ServicePage>
</template>
