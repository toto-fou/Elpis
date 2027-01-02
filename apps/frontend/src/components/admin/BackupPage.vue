<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/BackupPage.vue — Data › Backups: one to download now, the copy sent to another server, and the way back from an archive. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import type { BackupScope } from "../../features/admin/transfers";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import RemoteDestination from "./RemoteDestination.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const SCOPES = [
  { value: "full", label: "admin:maintenance.scope_full" },
  { value: "db", label: "admin:maintenance.scope_db" },
  { value: "sandboxes", label: "admin:maintenance.scope_sandboxes" },
] as const;
const RHYTHMS = ["6 hours", "12 hours", "1 days", "7 days", ""];

const adm = useAdminDomain();
const saved = ref<BackupScope>("full");
const restored = ref<BackupScope>("full");
const rhythms = computed(() => [...new Set([adm.remoteForm.rhythm, ...RHYTHMS])]);
function rhythmText(rhythm: string): string {
  if (!rhythm) return t("admin:backup.on_demand");
  if (rhythm === "7 days") return t("admin:backup.every_week");
  const [every, unit] = rhythm.split(" ");
  const count = Number(every);
  return unit === "hours"
    ? t("admin:backup.every_hours", { count })
    : t("admin:backup.every_days", { count });
}
</script>

<template>
  <ServicePage>
    <template #first>
      <ConsoleRow :label="t('admin:backup.now')" :hint="t('admin:maintenance.backup_hint')">
        <select v-model="saved" class="set-select" :aria-label="t('admin:backup.content')">
          <option v-for="s in SCOPES" :key="s.value" :value="s.value">{{ t(s.label) }}</option>
        </select>
        <button
          type="button"
          class="adm-btn"
          :class="adm.overview?.backup.at ? 'adm-tool' : 'adm-btn--primary'"
          @click="adm.downloadBackup(saved)"
        >
          <i class="ph ph-download-simple" aria-hidden="true"></i>{{ t("admin:backup.save") }}
        </button>
      </ConsoleRow>
      <ConsoleRow :label="t('admin:data.remote.title')" :hint="t('admin:data.remote.hint')" for="remote-on">
        <ConsoleSwitch
          id="remote-on"
          v-model="adm.remoteForm.enabled"
          :on-label="t('admin:settings.yes')"
          :off-label="t('admin:settings.no')"
        />
      </ConsoleRow>
      <template v-if="adm.remoteForm.enabled">
        <RemoteDestination />
        <ConsoleRow :label="t('admin:backup.content')" for="remote-scope">
          <select id="remote-scope" v-model="adm.remoteForm.scope" class="set-select">
            <option v-for="s in SCOPES" :key="s.value" :value="s.value">{{ t(s.label) }}</option>
          </select>
        </ConsoleRow>
        <ConsoleRow :label="t('admin:backup.rhythm')">
          <select v-model="adm.remoteForm.rhythm" class="set-select" :aria-label="t('admin:backup.rhythm')">
            <option v-for="r in rhythms" :key="r" :value="r">{{ rhythmText(r) }}</option>
          </select>
          <button
            type="button"
            class="adm-btn adm-tool"
            :disabled="adm.remoteBusy || adm.remoteChanged"
            :title="adm.remoteChanged ? t('admin:backup.save_first') : undefined"
            @click="adm.sendRemote()"
          >
            <i
              class="ph"
              :class="adm.remoteBusy ? 'ph-spinner-gap animate-spin' : 'ph-paper-plane-tilt'"
              aria-hidden="true"
            ></i
            >{{ t("admin:data.remote.send_now") }}
          </button>
          <div class="sv-line" role="status">
            <StatusText v-if="adm.remoteOutcome" :status="adm.remoteOutcome" />
          </div>
        </ConsoleRow>
      </template>
      <ConsoleRow :label="t('admin:data.restore.label')" :hint="t('admin:data.restore.hint')">
        <select v-model="restored" class="set-select" :aria-label="t('admin:backup.content')">
          <option v-for="s in SCOPES" :key="s.value" :value="s.value">{{ t(s.label) }}</option>
        </select>
        <button type="button" class="adm-btn adm-btn--danger" @click="adm.triggerRestore(restored)">
          <i class="ph ph-upload-simple" aria-hidden="true"></i>{{ t("admin:backup.choose") }}
        </button>
      </ConsoleRow>
    </template>
  </ServicePage>
</template>
