<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ToolHostsPage.vue — Sandbox › Tool hosts: the machines that run the sandboxes, their Docker, and which account is on which. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { says } from "../../features/admin/status";
import type { Status } from "../../features/admin/status";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import SandboxAlerts from "./SandboxAlerts.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const adm = useAdminDomain();
const hosts = computed(() => adm.toolhosts?.hosts ?? []);
const byAccount = computed(() => adm.toolhosts?.placement["strategy"] === "by_user");
type Host = (typeof hosts.value)[number];
/** Not asked yet, then what the host answered. */
function stateOf(host: Host): Status {
  if (host.reachable === null) return says("");
  if (!host.reachable) return says(t("admin:hosts.unreachable"), "down");
  if (!host.has_token) return says(t("admin:hosts.no_token"), "warn");
  return says(t("admin:hosts.tools", { count: Number(host.health?.["tools"]) || 0 }), "ok");
}
</script>

<template>
  <ServicePage :heading="t('admin:hosts.hosts')">
    <template #banner><SandboxAlerts /></template>
    <template #first>
      <p v-if="!hosts.length" class="adm-empty">{{ t("admin:hosts.none") }}</p>
      <div v-else class="sv-scroll">
        <table class="sv-table">
          <thead>
            <tr>
              <th scope="col">{{ t("admin:hosts.host") }}</th>
              <th scope="col">{{ t("admin:settings.address") }}</th>
              <th scope="col">{{ t("admin:hosts.state") }}</th>
              <th scope="col">{{ t("admin:hosts.accounts") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="host in hosts" :key="host.id">
              <th scope="row">{{ host.id }}</th>
              <td class="sv-code">{{ host.url }}</td>
              <td>
                <StatusText
                  :status="stateOf(host)"
                  :title="host.error || host.health?.families?.join(', ')"
                />
              </td>
              <td>{{ host.accounts }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <template v-if="adm.execHealthcheck?.daemon_ok">
        <ConsoleRow :label="t('admin:hosts.docker')">
          <span>{{ adm.execHealthcheck.server_version }}</span>
        </ConsoleRow>
        <ConsoleRow :label="t('admin:hosts.image')">
          <span class="sv-code">{{ adm.execHealthcheck.image }}</span>
        </ConsoleRow>
      </template>
      <ConsoleRow :label="t('admin:hosts.placement')" :hint="t('admin:hosts.placement_help')">
        <span>{{
          byAccount
            ? t("admin:hosts.by_account", { host: adm.toolhosts?.placement["host"] || hosts[0]?.id })
            : t("admin:hosts.single")
        }}</span>
      </ConsoleRow>
      <div v-if="byAccount && adm.toolhosts?.placements.length" class="sv-scroll">
        <table class="sv-table">
          <thead>
            <tr>
              <th scope="col">{{ t("admin:containers.account") }}</th>
              <th scope="col">{{ t("admin:hosts.host") }}</th>
              <td></td>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in adm.toolhosts.placements" :key="p.user_id">
              <th scope="row">{{ p.username || `#${p.user_id}` }}</th>
              <td>{{ p.host_id }}</td>
              <td class="sv-table__acts">
                <select
                  v-model="adm.toolhostMoveTarget[p.user_id]"
                  class="set-select"
                  :aria-label="t('admin:hosts.move_to', { name: p.username || `#${p.user_id}` })"
                >
                  <option :value="undefined">{{ t("admin:hosts.other") }}</option>
                  <option v-for="h in hosts.filter((x) => x.id !== p.host_id)" :key="h.id" :value="h.id">
                    {{ h.id }}
                  </option>
                </select>
                <button
                  type="button"
                  class="adm-btn adm-tool adm-btn--sm"
                  :disabled="!adm.toolhostMoveTarget[p.user_id] || adm.toolhostBusy"
                  :title="t('admin:hosts.move_help')"
                  @click="adm.migrateToolhostPlacement(p.user_id)"
                >
                  {{ t("admin:hosts.move") }}
                </button>
                <button
                  type="button"
                  class="adm-btn adm-btn--quiet adm-btn--sm"
                  :disabled="!adm.toolhostMoveTarget[p.user_id] || adm.toolhostBusy"
                  :title="t('admin:hosts.assign_help')"
                  @click="adm.assignToolhostPlacement(p.user_id)"
                >
                  {{ t("admin:hosts.assign") }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </ServicePage>
</template>
