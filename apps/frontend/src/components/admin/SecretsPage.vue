<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SecretsPage.vue — Models and services › Secrets page: instance secrets (shared LLM connectors and MCP servers, image engine), rotation and deletion. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { provideSecrets } from "../../features/secrets/manager";
import SecretsTable from "../secrets/SecretsTable.vue";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
provideSecrets(adm.secretsInstance);
</script>

<template>
  <div v-if="adm.adminTab === 'secrets'" class="animate-[fadeIn_0.2s]">
    <section id="secrets" class="adm-card elpis-secrets-carte scroll-mt-32">
      <header class="adm-card__head">
        <i class="ph ph-vault adm-card__icon" aria-hidden="true"></i>
        <div>
          <h3 class="adm-card__title">
            {{ t("admin:secrets.title") }}
            <span v-if="adm.secretsInstance.loaded" class="font-normal text-slate-500"
              >· {{ adm.secretsInstance.secrets.length }}</span
            >
          </h3>
          <span class="sr-only">{{ t("admin:secrets.help") }}</span>
        </div>
        <button
          type="button"
          class="ml-auto adm-btn adm-btn--icon"
          :title="t('admin:secrets.refresh')"
          :aria-label="t('admin:secrets.refresh_aria')"
          :disabled="adm.secretsInstance.loading"
          @click="adm.loadInstanceSecrets()"
        >
          <i class="ph ph-arrow-clockwise" aria-hidden="true"></i>
        </button>
      </header>
      <div class="px-4 pb-3">
        <SecretsTable />
      </div>
    </section>
  </div>
</template>
