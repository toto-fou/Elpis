<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/HistoryPage.vue — System › History: the settings changed from the console, by whom, what they were, and the way back to it. -->
<script setup lang="ts">
import { watch } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { isoUtc } from "../../features/admin/timestamps";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
// What was put back from here and saved is a change too.
watch(
  () => adm.adminDirtyCount,
  (count) => {
    if (!count) void adm.loadHistory();
  },
);
</script>

<template>
  <div class="sv-page">
    <section class="adm-card sv-card">
      <div class="adm-rows">
        <p v-if="adm.history.said" class="adm-empty">{{ adm.history.said }}</p>
        <div v-if="adm.history.saves.length" class="sv-scroll">
          <table class="sv-table sv-table--history">
            <thead>
              <tr>
                <th scope="col">{{ t("admin:history.when") }}</th>
                <th scope="col">{{ t("admin:history.who") }}</th>
                <th scope="col">{{ t("admin:changed.setting") }}</th>
                <th scope="col">{{ t("admin:history.before") }}</th>
                <th scope="col">{{ t("admin:history.after") }}</th>
                <td></td>
              </tr>
            </thead>
            <tbody v-for="(save, i) in adm.history.saves" :key="i">
              <tr v-for="(row, n) in save.rows" :key="row.path">
                <td v-if="!n" :rowspan="save.rows.length" :title="isoUtc(save.at)">{{ save.moment }}</td>
                <td v-if="!n" :rowspan="save.rows.length">{{ save.by }}</td>
                <th scope="row">
                  <button type="button" class="sv-name" @click="adm.goSetting(row.page, row.field)">
                    {{ row.name }}
                  </button>
                  <span v-if="row.place || row.part" class="adm-unit"
                    >{{ row.place }} <code v-if="row.part">{{ row.part }}</code></span
                  >
                </th>
                <td>
                  <span class="sv-value sv-value--past" :title="row.before">{{ row.before }}</span>
                </td>
                <td>
                  <span class="sv-value" :title="row.after">{{ row.after }}</span>
                </td>
                <td class="sv-table__acts">
                  <button v-if="row.back" type="button" class="adm-btn adm-tool" @click="row.back()">
                    <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i
                    >{{ t("admin:history.restore") }}
                  </button>
                </td>
              </tr>
              <tr v-if="save.more">
                <td :title="isoUtc(save.at)">{{ save.rows.length ? "" : save.moment }}</td>
                <td>{{ save.rows.length ? "" : save.by }}</td>
                <td colspan="4">{{ t("admin:history.more", { count: save.more }) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="adm.history.further" class="sv-foot">
          <button
            type="button"
            class="adm-btn adm-tool"
            :disabled="adm.history.reading"
            @click="adm.loadOlder()"
          >
            <i
              class="ph"
              :class="adm.history.reading ? 'ph-spinner-gap animate-spin' : 'ph-caret-down'"
              aria-hidden="true"
            ></i
            >{{ t("admin:history.older") }}
          </button>
        </div>
      </div>
    </section>
  </div>
</template>
