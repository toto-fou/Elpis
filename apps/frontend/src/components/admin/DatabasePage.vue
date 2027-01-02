<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/DatabasePage.vue — Data › Database: what holds the data and, once asked, its move to a PostgreSQL server. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { formatBytes } from "../../features/admin/formats";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import AddressInput from "./AddressInput.vue";
import AlertList from "./AlertList.vue";
import type { Alert } from "./AlertList.vue";
import ChoiceList from "./ChoiceList.vue";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";
import SecretInput from "./SecretInput.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const ENCRYPTIONS = [
  { value: "off" as const, text: t("admin:data.connection.tls_off") },
  { value: "require" as const, text: t("admin:data.connection.tls_require") },
  { value: "verify" as const, text: t("admin:data.connection.tls_verify") },
];

const adm = useAdminDomain();
const active = computed(() => adm.dbState?.active);
const sqlite = computed(() => active.value?.backend === "sqlite");
const forced = computed(() => adm.dbState?.env ?? []);
/** The engine itself is set outside the console: nothing can be moved from here. */
const fixed = computed(() =>
  forced.value.includes("APP_DB_BACKEND") ? t("admin:data.env_title", { names: "APP_DB_BACKEND" }) : "",
);
const alerts = computed<Alert[]>(() => [
  ...(active.value?.error
    ? [
        {
          id: "error",
          level: "danger" as const,
          title: t("admin:database.silent"),
          detail: active.value.error,
        },
      ]
    : []),
  ...(forced.value.length
    ? [
        {
          id: "env",
          level: "info" as const,
          title: t("admin:database.forced"),
          detail: forced.value.join(", "),
        },
      ]
    : []),
]);
const migrations = computed(() =>
  t("admin:data.migrations", {
    count: active.value?.migrations ?? 0,
    n: formatNumber(active.value?.migrations ?? 0),
  }),
);
const asked = ref(false);
const moving = computed(() => asked.value || !!adm.dbForm.address || adm.dbMoving);
</script>

<template>
  <ServicePage>
    <template #banner><AlertList v-if="alerts.length" :alerts="alerts" /></template>
    <template #first>
      <template v-if="active && !active.error">
        <ConsoleRow :label="t('admin:data.state.engine')">
          <b :title="[migrations, active.last_migration].filter(Boolean).join(' · ')">{{ active.version }}</b>
          <span v-if="sqlite" class="adm-unit">{{ t("admin:database.sqlite_fits") }}</span>
        </ConsoleRow>
        <ConsoleRow v-if="!sqlite" :label="t('admin:data.state.location')">
          <CopyText :text="active.location ?? ''" />
          <span v-if="active.size_bytes" class="adm-unit">{{ formatBytes(active.size_bytes) }}</span>
        </ConsoleRow>
        <ConsoleRow v-if="active.pool" :label="t('admin:database.connections')">
          <span class="adm-unit">{{
            t("admin:database.pool", { used: active.pool["in_use"], max: active.pool["max"] })
          }}</span>
        </ConsoleRow>
      </template>
      <template v-if="moving">
        <ConsoleRow
          :label="t('admin:data.connection.postgresql')"
          :hint="t('admin:database.address_help')"
          for="db-address"
        >
          <AddressInput
            id="db-address"
            v-model="adm.dbForm.address"
            :probe="adm.dbProbe"
            :placeholder="t('admin:database.address_example')"
            asked
            @change="adm.splitDatabaseAddress()"
            @test="adm.testDatabase()"
          />
        </ConsoleRow>
        <ConsoleRow :label="t('admin:data.connection.password')" for="db-password">
          <SecretInput id="db-password" :secret="adm.dbPassword" needed @write="adm.writeDbPassword" />
        </ConsoleRow>
        <ConsoleRow
          for="db-tls"
          :label="t('admin:database.encryption')"
          :hint="t('admin:database.encryption_help')"
        >
          <ChoiceList id="db-tls" v-model="adm.dbForm.tls" :options="ENCRYPTIONS" />
        </ConsoleRow>
        <ConsoleRow
          v-if="adm.dbReady || adm.dbOutcome"
          :label="t('admin:data.migrate.title')"
          :hint="t('admin:database.move_help')"
        >
          <button
            type="button"
            class="adm-btn adm-tool"
            :disabled="adm.dbBusy || adm.dbMoving"
            :title="t('admin:data.migrate.simulate_title')"
            @click="adm.simulateDatabase()"
          >
            <i
              class="ph"
              :class="adm.dbBusy ? 'ph-spinner-gap animate-spin' : 'ph-eye'"
              aria-hidden="true"
            ></i
            >{{ t("admin:data.migrate.simulate") }}
          </button>
          <button
            type="button"
            class="adm-btn adm-btn--primary"
            :disabled="!adm.dbReady || adm.dbMoving || !!fixed"
            :title="fixed || undefined"
            @click="adm.migrateDatabase()"
          >
            <i
              class="ph"
              :class="adm.dbMoving ? 'ph-spinner-gap animate-spin' : 'ph-arrow-right'"
              aria-hidden="true"
            ></i
            >{{ t("admin:data.migrate.run") }}
          </button>
          <div class="sv-line" role="status">
            <StatusText v-if="adm.dbOutcome" :status="adm.dbOutcome" />
          </div>
        </ConsoleRow>
      </template>
      <div class="sv-foot">
        <button v-if="!moving" type="button" class="adm-btn adm-tool" @click="asked = true">
          <i class="ph ph-arrow-right" aria-hidden="true"></i
          >{{ sqlite ? t("admin:database.to_postgres") : t("admin:database.other_server") }}
        </button>
        <button
          v-if="active?.backend && !sqlite"
          type="button"
          class="adm-btn adm-btn--danger-quiet sv-foot__end"
          :disabled="adm.dbMoving || !!fixed"
          :title="fixed || t('admin:data.migrate.back_title')"
          @click="adm.revertDatabaseToSqlite()"
        >
          <i class="ph ph-arrow-u-up-left" aria-hidden="true"></i>{{ t("admin:data.migrate.back_action") }}
        </button>
      </div>
    </template>
  </ServicePage>
</template>
