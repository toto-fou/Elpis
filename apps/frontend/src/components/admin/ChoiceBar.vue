<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ChoiceBar.vue — a few values side by side, one of which is chosen. -->
<script setup lang="ts" generic="V extends string | number | boolean">
/** `locked`: why a value cannot be chosen for now. */
defineProps<{ options: readonly { readonly value: V; readonly text: string; readonly locked?: string }[] }>();
const value = defineModel<V>({ required: true });
</script>

<template>
  <div class="np-seg">
    <button
      v-for="o in options"
      :key="String(o.value)"
      type="button"
      class="np-seg__btn"
      :class="{ 'is-on': o.value === value }"
      :aria-pressed="o.value === value"
      :disabled="!!o.locked"
      :title="o.locked || undefined"
      @click="value = o.value"
    >
      {{ o.text }}
    </button>
  </div>
</template>
