<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RetentionPage.vue — Data › Retention: how long each trace is kept, and the metrics to export or clear. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
/** Rows offered as they are before they are deleted. */
const EXPORTS = [
  { id: "usage_events", text: "admin:settings.retention.usage" },
  { id: "metric_events", text: "admin:settings.retention.counters" },
] as const;
</script>

<template>
  <ServicePage>
    <template #last>
      <ConsoleRow :label="t('admin:retention.export')" :hint="t('admin:retention.export_help')">
        <button
          v-for="table in EXPORTS"
          :key="table.id"
          type="button"
          class="adm-btn adm-tool"
          @click="adm.exportRows(table.id)"
        >
          <i class="ph ph-download-simple" aria-hidden="true"></i>{{ t(table.text) }}
        </button>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:retention.metrics')" :hint="t('admin:retention.reset_help')">
        <button type="button" class="adm-btn adm-btn--danger" @click="adm.resetMetrics()">
          <i class="ph ph-eraser" aria-hidden="true"></i>{{ t("admin:retention.reset") }}
        </button>
      </ConsoleRow>
    </template>
  </ServicePage>
</template>
