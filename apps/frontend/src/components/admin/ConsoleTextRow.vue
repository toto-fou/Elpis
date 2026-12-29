<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleTextRow.vue — setting row of one text input; other attributes go to the input; read by admin-fields.mts. -->
<script setup lang="ts">
import ConsoleRow from "./ConsoleRow.vue";

defineOptions({ inheritAttrs: false });
const value = defineModel<string>();
defineProps<{ id: string; label: string; hint?: string; bare?: boolean }>();
</script>

<template>
  <ConsoleRow :label="label" :hint="hint" :for="id" :bare="bare">
    <input :id="id" v-model="value" v-bind="$attrs" />
  </ConsoleRow>
</template>
