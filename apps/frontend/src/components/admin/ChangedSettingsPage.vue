<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ChangedSettingsPage.vue — System › Changed settings: every setting that is not at its default, where it is, its key in config.json, the way back and the file itself. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { NAV_ADMIN } from "../../features/admin/registry";
import { keyInFile } from "../../features/admin/settings";
import { t } from "../../platform/i18n";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
/** Where each page is in the menu. */
const places = new Map(
  NAV_ADMIN.families.flatMap((family) =>
    family.pages.map((page) => [page.id as string, `${t(family.labelKey)} › ${page.label}`] as const),
  ),
);
const rows = computed(() =>
  adm.changedSettings.map(({ page, setting }) => ({
    page,
    setting,
    place: places.get(page),
    value: adm.settingText(setting, adm.readField(setting.field)) || t("admin:changed.custom"),
    usual: adm.settingUsual(setting) || t("admin:settings.none"),
    // A list drawn by its page and a key are not put back from here.
    back: !["own", "secret"].includes(setting.kind) && adm.settingEdited(setting),
  })),
);
</script>

<template>
  <ServicePage :heading="t('admin:changed.heading')">
    <template #first>
      <p v-if="!rows.length" class="adm-empty">{{ t("admin:status.all_default") }}</p>
      <div v-else class="sv-scroll">
        <table class="sv-table">
          <thead>
            <tr>
              <th scope="col">{{ t("admin:changed.setting") }}</th>
              <th scope="col">{{ t("admin:changed.value") }}</th>
              <th scope="col">{{ t("admin:changed.usual") }}</th>
              <th scope="col">{{ t("admin:changed.key") }}</th>
              <td></td>
            </tr>
          </thead>
          <tbody>
            <tr v-for="{ page, setting, place, value, usual, back } in rows" :key="setting.field">
              <th scope="row">
                <button type="button" class="adm-link" @click="adm.goSetting(page, setting.field)">
                  {{ t(setting.label) }}
                </button>
                <span class="adm-unit">{{ place }}</span>
              </th>
              <td>
                <span class="sv-value" :title="value">{{ value }}</span>
              </td>
              <td>
                <span class="sv-value" :title="usual">{{ usual }}</span>
              </td>
              <td>
                <code>{{ keyInFile(setting.field) }}</code>
              </td>
              <td class="sv-table__acts">
                <button
                  v-if="back"
                  type="button"
                  class="adm-btn adm-btn--icon"
                  :title="t('admin:settings.restore', { value: usual })"
                  :aria-label="t('admin:settings.restore', { value: usual })"
                  @click="adm.restoreSetting(setting)"
                >
                  <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>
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
          :title="t('admin:changed.download_help')"
          @click="adm.downloadConfig()"
        >
          <i class="ph ph-download-simple" aria-hidden="true"></i>{{ t("admin:changed.download") }}
        </button>
      </div>
    </template>
  </ServicePage>
</template>
