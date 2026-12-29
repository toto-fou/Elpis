<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/UpkeepRow.vue — row of the daily upkeep pass: one number and its unit; other attributes go to the input; read by admin-fields.mts. -->
<script setup lang="ts">
import ConsoleRow from "./ConsoleRow.vue";

defineOptions({ inheritAttrs: false });
const value = defineModel<number>();
defineProps<{ id: string; label: string; hint: string; unit: string }>();
</script>

<template>
  <ConsoleRow :label="label" :hint="hint" :for="id">
    <div class="flex items-center gap-2">
      <input
        :id="id"
        v-model.number="value"
        type="number"
        min="0"
        class="set-input w-24 tabular-nums"
        v-bind="$attrs"
      />
      <span class="adm-row__hint">{{ unit }}</span>
    </div>
  </ConsoleRow>
</template>
