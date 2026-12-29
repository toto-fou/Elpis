<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleSwitchRow.vue — setting row of one switch; other attributes go to the switch; read by admin-fields.mts. -->
<script setup lang="ts">
import ConsoleRow from "./ConsoleRow.vue";
import ConsoleSwitch from "./ConsoleSwitch.vue";

defineOptions({ inheritAttrs: false });
const active = defineModel<boolean>();
defineProps<{ id: string; label: string; hint?: string; bare?: boolean }>();
</script>

<template>
  <ConsoleRow :label="label" :hint="hint" :for="id" :bare="bare">
    <ConsoleSwitch :id="id" v-model="active" v-bind="$attrs" />
  </ConsoleRow>
</template>
