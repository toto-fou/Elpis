<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ServerPlaces.vue — foot of a console page: where on the server is kept what the page is about. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { loadingOf } from "../../features/admin/load-tracking";
import { t } from "../../platform/i18n";
import CopyText from "./CopyText.vue";

const adm = useAdminDomain();
// A page is mounted again for each address; none waits for the sizes.
const page: string = adm.adminTab;
void adm.loadPlaces();
void adm.loadFolders();
const rows = computed(() =>
  adm.places.rows.filter(({ here, pages }) => here && pages.some((id) => id === page)),
);
const failure = computed(() => loadingOf(["loadPlaces", "loadFolders"]).failures[0]);
</script>

<template>
  <section v-if="rows.length || failure" class="sv-places">
    <header>
      <h2>{{ t("admin:folders.on_server") }}</h2>
      <button type="button" class="adm-link" @click="adm.goAdminPage('folders')">
        {{ t("admin:folders.all") }}
      </button>
    </header>
    <p v-if="failure" class="adm-empty">{{ failure.message }}</p>
    <ul>
      <li v-for="row in rows" :key="row.id" :title="row.help">
        <span>{{ row.name }}</span>
        <CopyText :text="row.path" />
        <span :title="row.partial">{{ row.size }}</span>
      </li>
    </ul>
  </section>
</template>
