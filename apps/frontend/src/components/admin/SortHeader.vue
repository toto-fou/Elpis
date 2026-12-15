<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SortHeader.vue — sortable column header (aria-sort, sort button). -->
<script setup lang="ts">
import { ariaSort } from "../../features/admin/pagination";
import type { Sort } from "../../features/admin/pagination";

defineProps<{ col: string; label: string; sort: Sort; right?: boolean; hint?: string }>();
const emit = defineEmits<{ sort: [col: string] }>();
</script>

<template>
  <th :class="right ? 'text-right' : 'text-left'" :aria-sort="ariaSort(sort, col)" :title="hint">
    <button type="button" class="sup-tri" @click="emit('sort', col)">
      {{ label }}
      <i
        class="ph"
        :class="
          sort.col === col ? (sort.dir === 'asc' ? 'ph-caret-up' : 'ph-caret-down') : 'ph-caret-up-down'
        "
        aria-hidden="true"
      ></i>
    </button>
  </th>
</template>
