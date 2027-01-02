<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SplitTable.vue — console: small table beside the charts of the last minutes. -->
<script setup lang="ts">
import type { TableRow } from "../../features/admin/measure-rows";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

defineProps<{
  columns: readonly { readonly text: TextKey }[];
  rows: readonly TableRow[];
}>();
</script>

<template>
  <div class="mt-table" :style="{ '--k': columns.length || 1 }">
    <div class="mt-table__head">
      <span class="mt-table__title"><slot name="title"></slot></span>
      <span v-for="column in columns" :key="column.text">{{ t(column.text) }}</span>
    </div>
    <div v-for="row in rows" :key="row.key" class="mt-table__row" :title="row.title || undefined">
      <b>{{ row.name }}</b>
      <span v-for="(cell, i) in row.cells" :key="i" :class="{ 'is-failure': cell.failure }">{{
        cell.text
      }}</span>
    </div>
    <p v-if="!rows.length" class="mt-empty">{{ t("admin:metrics.nothing") }}</p>
  </div>
</template>
