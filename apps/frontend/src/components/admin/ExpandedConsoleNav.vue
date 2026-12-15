<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ExpandedConsoleNav.vue — console navigation: groups always expanded and a field that filters the pages. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { filterTree } from "../../features/admin/tree";
import { useAdminDomain } from "../../features/admin/domain";
import { NAV_ADMIN } from "../../features/admin/registry";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
const request = ref("");
const groups = computed(() => filterTree(NAV_ADMIN.pages, adm.adminIsAdmin, request.value));

function openFirst(): void {
  const group = groups.value[0];
  const first = group?.pagesVisibles[0];
  if (first)
    void adm.goAdminPage(first.id, group.foundTab[first.id]).then((ok) => ok && (request.value = ""));
}
</script>

<template>
  <div class="adm-nav-arbre">
    <div class="adm-nav-arbre__recherche">
      <i class="ph ph-magnifying-glass" aria-hidden="true"></i>
      <input
        v-model="request"
        type="search"
        data-recherche-pages
        :placeholder="t('admin:nav.search_pages')"
        :aria-label="t('admin:nav.filter_pages')"
        autocomplete="off"
        @keydown.enter.prevent="openFirst"
        @keydown.esc="request = ''"
      />
      <button
        type="button"
        class="adm-rail__icon"
        :title="t('admin:nav.search_setting_title')"
        :aria-label="t('admin:nav.search_setting')"
        aria-keyshortcuts="Control+K"
        @click="adm.openPalette"
      >
        <kbd>{{ t("admin:shell.shortcut.palette") }}</kbd>
      </button>
    </div>
    <nav class="adm-nav" :aria-label="t('admin:nav.label')">
      <p v-if="!groups.length" class="adm-nav-arbre__vide" role="status">{{ t("admin:nav.no_page") }}</p>
      <ul>
        <li v-for="g in groups" :key="g.id" :data-groupe="g.id">
          <button
            v-if="g.pages.length === 1"
            type="button"
            class="adm-nav__entry"
            :aria-current="adm.adminTab === g.pages[0] ? 'page' : undefined"
            @click="adm.goAdminPage(g.pages[0] ?? '')"
          >
            <i class="ph adm-nav__icon" :class="g.icon" aria-hidden="true"></i>
            <span class="adm-nav__label">{{ t(g.labelKey) }}</span>
            <span
              v-if="g.id === 'overview' && adm.overviewAttention"
              class="adm-nav__count"
              :title="t('admin:nav.attention', { count: adm.overviewAttention })"
              >{{ adm.overviewAttention }}<span class="sr-only"> {{ t("admin:nav.to_review") }}</span></span
            >
          </button>
          <template v-else>
            <div :id="'adm-groupe-' + g.id" class="adm-nav__entry adm-nav__groupe">
              <i class="ph adm-nav__icon" :class="g.icon" aria-hidden="true"></i>
              <span class="adm-nav__label">{{ t(g.labelKey) }}</span>
            </div>
            <ul class="adm-nav__subs" :aria-labelledby="'adm-groupe-' + g.id">
              <li v-for="p in g.pagesVisibles" :key="p.id">
                <button
                  type="button"
                  class="adm-nav__sub"
                  :aria-current="adm.adminTab === p.id ? 'page' : undefined"
                  @click="adm.goAdminPage(p.id, g.foundTab[p.id])"
                >
                  <span class="adm-nav__label">{{ t(p.labelKey) }}</span>
                </button>
              </li>
            </ul>
          </template>
        </li>
      </ul>
    </nav>
  </div>
</template>
