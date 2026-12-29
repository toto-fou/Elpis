<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleNumberRow.vue — setting row of one number, with its unit if any; other attributes go to the input; read by admin-fields.mts. -->
<script setup lang="ts">
import ConsoleNumberField from "./ConsoleNumberField.vue";
import ConsoleRow from "./ConsoleRow.vue";

defineOptions({ inheritAttrs: false });
const value = defineModel<unknown>();
defineProps<{ id: string; label: string; hint?: string; unit?: string; bare?: boolean }>();
</script>

<template>
  <ConsoleRow :label="label" :hint="hint" :for="id" :bare="bare">
    <ConsoleNumberField :id="id" v-model="value" v-bind="$attrs" :unit="unit" />
  </ConsoleRow>
</template>
