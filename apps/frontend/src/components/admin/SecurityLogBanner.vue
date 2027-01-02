<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SecurityLogBanner.vue — Logs › Security: status banner of the log (retention, freeze, forwarding, clock, disk, signature, alerts). -->
<script setup lang="ts">
import { computed } from "vue";

import { formatNumber } from "../../platform/format";

import { useAdminDomain } from "../../features/admin/domain";
import { bannerCells, writersSummary } from "../../features/admin/security-log-display";
import { localDateTime, isoUtc } from "../../features/admin/timestamps";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const logState = computed(() => adm.securityState);
/** The freeze is already a cell of its own. */
const alerts = computed(() => (logState.value?.alerts ?? []).filter(({ id }) => id !== "audit-hold"));
const cells = computed(() => (logState.value ? bannerCells(logState.value) : []));
</script>

<template>
  <section class="adm-card" :aria-label="t('admin:security_log.banner.label')">
    <div v-if="!logState" class="px-4 py-3 text-xs adm-muted" role="status">
      <template v-if="adm.securityStateFailure">
        <i class="ph ph-warning-circle" aria-hidden="true"></i>
        {{ t("admin:security_log.banner.unavailable") }}
        <button type="button" class="adm-link" @click="adm.loadLogState()">
          {{ t("common:actions.retry") }}
        </button>
      </template>
      <template v-else>
        <span class="adm-skeleton inline-block h-3 w-64 align-middle" aria-hidden="true"></span>
        <span class="sr-only">{{ t("admin:security_log.banner.loading") }}</span>
      </template>
    </div>
    <template v-else>
      <div class="sup-secu-bandeau">
        <div v-for="c in cells" :key="c.key" class="sup-secu-bandeau__cell" :title="c.detail">
          <div class="sup-secu-bandeau__lbl">{{ c.label }}</div>
          <div class="sup-secu-bandeau__val">
            <span class="adm-status" :data-state="c.state"
              ><i class="ph" :class="c.icon" aria-hidden="true"></i> {{ c.value }}</span
            >
          </div>
          <div class="sup-secu-bandeau__det">{{ c.detail }}</div>
        </div>
      </div>
      <ul v-if="alerts.length" class="sup-secu-alertes" :aria-label="t('admin:security_log.banner.alerts')">
        <li v-for="a in alerts" :key="a.id" :data-niveau="a.level">
          <i class="ph" :class="a.level === 'info' ? 'ph-info' : 'ph-warning'" aria-hidden="true"></i>
          <span
            ><b>{{ a.title }}</b> {{ a.detail }}</span
          >
        </li>
      </ul>
      <div class="sup-secu-bandeau__pied">
        <span v-if="logState.signed"
          ><i class="ph ph-seal-check" aria-hidden="true"></i>
          <i18next :translation="t('admin:security_log.banner.signed')"
            ><template #kid
              ><span class="sup-mono">{{ logState.kid }}</span></template
            ></i18next
          ></span
        >
        <span v-else class="sup-secu-avert"
          ><i class="ph ph-seal-warning" aria-hidden="true"></i>
          {{ t("admin:security_log.banner.unsigned") }}</span
        >
        <span aria-hidden="true">·</span>
        <span class="sup-mono">{{ logState.directory }}</span>
        <template v-if="logState.write_failures.count">
          <span aria-hidden="true">·</span>
          <span class="sup-secu-danger" :title="logState.write_failures.last_error ?? undefined"
            ><i class="ph ph-warning-octagon" aria-hidden="true"></i>
            {{
              t("admin:security_log.banner.write_failures", {
                count: logState.write_failures.count,
                n: formatNumber(logState.write_failures.count),
              })
            }}</span
          >
        </template>
        <span aria-hidden="true">·</span>
        <span>{{ writersSummary(logState) }}</span>
        <span aria-hidden="true">·</span>
        <span :title="isoUtc(logState.generated_at)">{{
          t("admin:security_log.banner.state_at", { time: localDateTime(logState.generated_at).slice(-8) })
        }}</span>
        <button
          type="button"
          class="adm-link sup-secu-bandeau__lien"
          @click="adm.goAdminPage('audit-logging')"
        >
          {{ t("admin:security_log.banner.configure") }} <i class="ph ph-arrow-right" aria-hidden="true"></i>
        </button>
      </div>
    </template>
  </section>
</template>
