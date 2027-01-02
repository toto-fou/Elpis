<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ScreenMemory.vue — what the assistant's browser learnt of each site: its tree, and what to forget or learn again. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const all = computed({
  get: () => adm.axSelected.length === adm.axSites.length,
  set: (chosen) => adm.selectAllAx(chosen),
});
</script>

<template>
  <details v-if="adm.axSites.length" class="sv-more">
    <summary :title="t('admin:screens.help')">
      <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t("admin:screens.title")
      }}<span>{{ t("admin:screens.count", { count: adm.axSites.length }) }}</span>
    </summary>
    <div>
      <div class="sv-scroll">
        <table class="sv-table">
          <thead>
            <tr>
              <th class="sv-table__tick">
                <input v-model="all" type="checkbox" :aria-label="t('admin:screens.select_all')" />
              </th>
              <th scope="col">{{ t("admin:screens.site") }}</th>
              <th scope="col">{{ t("admin:screens.buttons") }}</th>
              <th scope="col">{{ t("admin:screens.pages") }}</th>
              <th scope="col">{{ t("admin:screens.ways") }}</th>
              <td></td>
            </tr>
          </thead>
          <tbody>
            <template v-for="s in adm.axSites" :key="s.site">
              <tr>
                <td>
                  <input
                    v-model="adm.axSelected"
                    type="checkbox"
                    :value="s.site"
                    :aria-label="t('admin:screens.select', { site: s.site })"
                  />
                </td>
                <th scope="row">{{ s.site }}</th>
                <td>{{ s.elements }}</td>
                <td>{{ s.paths }}</td>
                <td>{{ s.transitions }}</td>
                <td class="sv-table__acts">
                  <button
                    type="button"
                    class="adm-link"
                    :aria-expanded="!!adm.axExpanded[s.site]"
                    :aria-label="t('admin:screens.see_site', { site: s.site })"
                    @click="adm.toggleAxSite(s.site)"
                  >
                    {{ t(adm.axExpanded[s.site] ? "admin:screens.hide" : "admin:screens.see") }}
                  </button>
                </td>
              </tr>
              <tr v-if="adm.axExpanded[s.site]" class="sv-table__more">
                <td colspan="6">
                  <pre class="sv-tree">{{ adm.axTrees[s.site] || t("common:states.loading") }}</pre>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div class="sv-foot">
        <button
          type="button"
          class="adm-btn adm-tool"
          :disabled="!adm.axSelected.length"
          :title="t('admin:screens.again_help')"
          @click="adm.learnAxAgain()"
        >
          <i class="ph ph-arrows-clockwise" aria-hidden="true"></i>{{ t("admin:screens.again") }}
        </button>
        <button
          type="button"
          class="adm-btn adm-tool"
          :disabled="!adm.axSelected.length"
          @click="adm.forgetAx()"
        >
          <i class="ph ph-eraser" aria-hidden="true"></i>{{ t("admin:screens.forget") }}
        </button>
        <button
          v-if="adm.user?.role === 'admin'"
          type="button"
          class="adm-btn adm-btn--danger sv-foot__end"
          @click="adm.forgetAllAx()"
        >
          {{ t("admin:screens.forget_all") }}
        </button>
      </div>
    </div>
  </details>
</template>
