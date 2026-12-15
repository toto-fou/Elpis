<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleNumberField.vue — console number input followed by its unit; id, data-field, bounds and classes go to the input. -->
<script setup lang="ts">
defineOptions({ inheritAttrs: false });
const value = defineModel<unknown>();
defineProps<{ unit: string }>();
</script>

<template>
  <div class="flex items-center gap-2">
    <input v-model.number="value" type="number" class="set-input adm-num" v-bind="$attrs" />
    <span class="adm-unit">{{ unit }}</span>
  </div>
</template>
