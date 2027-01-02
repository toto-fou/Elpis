<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/GroupMenu.vue — the groups to tick, in a list that unfolds. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import CheckMenu from "./CheckMenu.vue";

/** In ascending order. */
const chosen = defineModel<number[]>({ required: true });
const adm = useAdminDomain();
const options = computed(() =>
  adm.groupsList.map((g) => ({ value: g.id, text: g.name, title: g.description || undefined })),
);
function toggle(id: number): void {
  const others = chosen.value.filter((group) => group !== id);
  chosen.value = others.length < chosen.value.length ? others : [...others, id].sort((a, b) => a - b);
}
</script>

<template>
  <CheckMenu :label="t('admin:accounts.col.groups')" :options="options" :chosen="chosen" @toggle="toggle" />
</template>
