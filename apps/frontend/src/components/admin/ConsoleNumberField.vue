<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleNumberField.vue — console number input, followed by its unit when it has one; id, data-field, bounds and classes go to the input. -->
<script setup lang="ts">
defineOptions({ inheritAttrs: false });
const value = defineModel<unknown>();
/** Without a unit the input stands alone; an empty one keeps its box. */
defineProps<{ unit?: string }>();
</script>

<template>
  <input
    v-if="unit === undefined"
    v-model.number="value"
    type="number"
    class="set-input adm-num"
    v-bind="$attrs"
  />
  <div v-else class="flex items-center gap-2">
    <input v-model.number="value" type="number" class="set-input adm-num" v-bind="$attrs" />
    <span v-if="unit" class="adm-unit">{{ unit }}</span>
  </div>
</template>
