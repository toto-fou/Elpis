<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ScrapeToken.vue — Metrics: address and token a Prometheus server collects the metrics with. -->
<script setup lang="ts">
import { computed, onMounted } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const TOKEN_FORMS = { bearer: "Authorization: Bearer", query: "?token=" } as const;
const values = computed(() => [
  { text: adm.prometheusUrl(), copy: t("admin:metrics.token.copy_url") },
  ...(adm.scrapeToken?.token
    ? [{ text: adm.scrapeToken.token, copy: t("admin:metrics.token.copy_token") }]
    : []),
]);
onMounted(() => void adm.loadScrapeToken());
</script>

<template>
  <div role="dialog" :aria-label="t('admin:metrics.collect')">
    <div class="adm-pop__head">
      <b>{{ t("admin:metrics.collect") }}</b>
    </div>
    <div class="space-y-3 p-3">
      <div v-for="value in values" :key="value.copy" class="flex items-center gap-2">
        <code class="adm-code flex-1 truncate">{{ value.text }}</code>
        <button
          type="button"
          class="adm-btn adm-btn--icon"
          :title="value.copy"
          :aria-label="value.copy"
          @click="adm.copyToClipboard(value.text)"
        >
          <i class="ph ph-copy" aria-hidden="true"></i>
        </button>
      </div>
      <p class="adm-row__hint">
        <i18next :translation="t('admin:metrics.token.help')">
          <template #bearer>
            <code>{{ TOKEN_FORMS.bearer }}</code>
          </template>
          <template #query>
            <code>{{ TOKEN_FORMS.query }}</code>
          </template>
        </i18next>
      </p>
      <div v-if="adm.scrapeToken" class="flex gap-2">
        <button type="button" class="adm-btn adm-tool" @click="adm.setScrapeToken('generate')">
          <i class="ph ph-key" aria-hidden="true"></i>
          {{
            adm.scrapeToken.configured
              ? t("admin:metrics.token.regenerate")
              : t("admin:metrics.token.generate")
          }}
        </button>
        <button
          v-if="adm.scrapeToken.configured"
          type="button"
          class="adm-btn adm-btn--danger"
          @click="adm.setScrapeToken('revoke')"
        >
          {{ t("admin:metrics.token.revoke") }}
        </button>
      </div>
    </div>
  </div>
</template>
