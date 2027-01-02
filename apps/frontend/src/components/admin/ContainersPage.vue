<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ContainersPage.vue — Sandbox › Containers: the sandbox of each account, to stop or delete, and after how long an idle one stops. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { elapsed, glued, megabytes, NO_FIGURE } from "../../features/admin/figures";
import { says } from "../../features/admin/status";
import type { Status } from "../../features/admin/status";
import { shortLocal } from "../../features/admin/timestamps";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import SandboxAlerts from "./SandboxAlerts.vue";
import ServicePage from "./ServicePage.vue";
import StatusText from "./StatusText.vue";

const adm = useAdminDomain();
/** State of a container as Docker names it: its sign and its word. */
const STATES: Readonly<Record<string, readonly [Status["sign"], TextKey]>> = {
  running: ["ok", "admin:containers.running"],
  exited: ["off", "admin:containers.stopped"],
  created: ["off", "admin:containers.created"],
  paused: ["warn", "admin:containers.paused"],
  restarting: ["warn", "admin:containers.restarting"],
};
const stateOf = (state: string): Status => {
  const [sign, text] = STATES[state] ?? ["warn", null];
  return says(text ? t(text) : state, sign);
};
const memoryOf = (bytes: number | null): string =>
  glued(bytes === null ? NO_FIGURE : megabytes(bytes / 2 ** 20));
</script>

<template>
  <ServicePage :heading="t('admin:containers.per_account')">
    <template #banner><SandboxAlerts /></template>
    <template #first>
      <p v-if="!adm.sandboxContainers?.length" class="adm-empty">
        {{ adm.sandboxContainers ? t("admin:containers.none") : t("admin:containers.unavailable") }}
      </p>
      <div v-else class="sv-scroll">
        <table class="sv-table">
          <thead>
            <tr>
              <th scope="col">{{ t("admin:containers.account") }}</th>
              <th scope="col">{{ t("admin:containers.state") }}</th>
              <th scope="col">{{ t("admin:containers.since") }}</th>
              <th scope="col">{{ t("admin:containers.memory") }}</th>
              <td></td>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in adm.sandboxContainers" :key="c.id">
              <th scope="row" :title="c.name">{{ c.username || `#${c.user_id}` }}</th>
              <td>
                <StatusText :status="stateOf(c.state)" />
              </td>
              <td :title="c.since === null ? undefined : shortLocal(c.since * 1000)">
                {{ c.since === null ? NO_FIGURE[0] : elapsed(c.since) }}
              </td>
              <td>{{ memoryOf(c.memory_bytes) }}</td>
              <td class="sv-table__acts">
                <button
                  v-if="c.state === 'running'"
                  type="button"
                  class="adm-btn adm-btn--icon"
                  :title="t('admin:containers.stop')"
                  :aria-label="t('admin:containers.stop_of', { name: c.username })"
                  @click="adm.endSandbox(c, 'stop')"
                >
                  <i class="ph ph-stop-circle" aria-hidden="true"></i>
                </button>
                <button
                  type="button"
                  class="adm-btn adm-btn--icon adm-btn--icon-danger"
                  :title="t('common:actions.delete')"
                  :aria-label="t('admin:containers.delete_of', { name: c.username })"
                  @click="adm.endSandbox(c, 'delete')"
                >
                  <i class="ph ph-trash" aria-hidden="true"></i>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="sv-foot">
        <button
          type="button"
          class="adm-btn adm-tool"
          :title="t('admin:containers.stop_idle_help')"
          @click="adm.stopIdleSandboxes()"
        >
          <i class="ph ph-broom" aria-hidden="true"></i>{{ t("admin:containers.stop_idle") }}
        </button>
        <button type="button" class="adm-btn adm-btn--quiet" @click="adm.loadSandboxContainers()">
          <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>{{ t("admin:containers.refresh") }}
        </button>
      </div>
    </template>
  </ServicePage>
</template>
