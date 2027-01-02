<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/FoldersPage.vue — Data › Folders: where the application keeps what it holds, the space each thing takes, the variable that moves it, and the command that moves the folders of the accounts. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { placeField } from "../../features/admin/folders";
import { formatBytes } from "../../features/admin/formats";
import { t } from "../../platform/i18n";
import ConsoleRow from "./ConsoleRow.vue";
import CopyText from "./CopyText.vue";

const ENV = ".env";
const adm = useAdminDomain();
const groups = computed(() => [...Map.groupBy(adm.places.rows, ({ group }) => group)]);
/** File the variables are written in, as the server names it. */
const env = computed(() => adm.places.rows.find(({ id }) => id === "env")?.path ?? ENV);
const share = computed(() => {
  const { used, free } = adm.places;
  return used ? used / (used + free) : 0;
});
const move = computed(() => `sudo ./elpis sandbox-dir ${t("admin:folders.move.target")}`);
</script>

<template>
  <div class="sv-page">
    <section class="adm-card sv-disk">
      <p>
        <b>{{ adm.places.used === null ? "…" : formatBytes(adm.places.used) }}</b>
        <span>{{ t("admin:folders.used") }}</span>
        <span :title="t('admin:folders.free_help')">{{
          t("admin:folders.free", { size: formatBytes(adm.places.free) })
        }}</span>
      </p>
      <span class="st-gauge" aria-hidden="true"><i :style="{ scale: `${share} 1` }"></i></span>
    </section>
    <section class="adm-card sv-card">
      <div class="adm-rows sv-scroll">
        <table class="sv-table sv-table--places">
          <thead>
            <tr>
              <th scope="col">{{ t("admin:folders.content") }}</th>
              <th scope="col">{{ t("admin:data.state.location") }}</th>
              <th scope="col">{{ t("admin:metrics.size") }}</th>
              <th scope="col" :title="t('admin:folders.variable_help', { file: env })">
                {{ t("admin:folders.variable") }}
              </th>
            </tr>
          </thead>
          <tbody v-for="[group, rows] in groups" :key="group">
            <tr class="sv-table__group">
              <th scope="rowgroup" colspan="4">{{ group }}</th>
            </tr>
            <tr v-for="row in rows" :key="row.id" :data-field="placeField(row.id)" :title="row.help">
              <th scope="row">
                <button
                  v-if="row.pages[0]"
                  type="button"
                  class="sv-name"
                  @click="adm.goAdminPage(row.pages[0])"
                >
                  {{ row.name }}
                </button>
                <template v-else>{{ row.name }}</template>
              </th>
              <td><CopyText :text="row.path" /></td>
              <td :title="row.partial">{{ row.size }}</td>
              <td>
                <code v-if="row.variable">{{ row.variable }}</code>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <section class="adm-card sv-card">
      <h2>{{ t("admin:folders.move.title") }}</h2>
      <div class="adm-rows">
        <ConsoleRow :label="t('admin:folders.sandboxes')" :hint="t('admin:folders.move.help')">
          <CopyText :text="move" />
        </ConsoleRow>
      </div>
    </section>
  </div>
</template>
