<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RoutinesAdminPage.vue — Assistant › Routines: what routines may do, then those of every account, to pause or resume. -->
<script setup lang="ts">
import type { AdminRoutine } from "@elpis/contracts";

import { useAdminDomain } from "../../features/admin/domain";
import { says } from "../../features/admin/status";
import type { Status } from "../../features/admin/status";
import { cronToText } from "../../features/routines/schedule";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import ConsoleSwitch from "./ConsoleSwitch.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const adm = useAdminDomain();

function trigger(r: AdminRoutine): string {
  if (r.cron_expr) return cronToText(r.cron_expr);
  if (r.webhook_enabled) return t("admin:routines.webhook");
  return t(r.trigger_after_id === null ? "admin:routines.manual" : "admin:routines.chained");
}
/** Under way, waiting, else when it last ran. */
function last(r: AdminRoutine): Status {
  if (r.running_count > 0) return says(t("admin:routines.running"), "ok");
  if (r.waiting_count > 0) return says(t("admin:routines.waiting"), "todo");
  if (r.last_started_at === null) return says(t("admin:routines.never"));
  return says(formatDateTime(r.last_started_at * 1000, { dateStyle: "short", timeStyle: "short" }));
}
</script>

<template>
  <ServicePage>
    <template #below>
      <section class="adm-card sv-card">
        <h2>{{ t("admin:routines.of_accounts") }}</h2>
        <div class="adm-rows">
          <p v-if="!adm.adminRoutines?.length" class="adm-empty">
            {{ t(adm.adminRoutines ? "admin:routines.empty" : "admin:routines.load_failed") }}
          </p>
          <div v-else class="sv-scroll">
            <table class="sv-table" data-admin-routines>
              <thead>
                <tr>
                  <th scope="col">{{ t("admin:routines.name") }}</th>
                  <th scope="col">{{ t("admin:containers.account") }}</th>
                  <th scope="col">{{ t("admin:routines.trigger") }}</th>
                  <th scope="col">{{ t("admin:routines.last") }}</th>
                  <td></td>
                </tr>
              </thead>
              <tbody>
                <tr v-for="r in adm.adminRoutines" :key="r.id" :data-admin-routine="r.id">
                  <th scope="row">{{ r.name }}</th>
                  <td>{{ r.owner }}</td>
                  <td>{{ trigger(r) }}</td>
                  <td>
                    <StatusText :status="last(r)" />
                  </td>
                  <td class="sv-table__acts">
                    <ConsoleSwitch
                      :model-value="r.enabled"
                      text=""
                      :title="t(r.enabled ? 'admin:routines.pause' : 'admin:routines.resume')"
                      :aria-label="r.name"
                      @update:model-value="adm.setAdminRoutineEnabled(r, $event === true)"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </template>
  </ServicePage>
</template>
