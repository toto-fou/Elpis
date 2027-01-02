<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ChoiceList.vue — list that unfolds on a few values, one of which is chosen; its tooltip says why some cannot be. -->
<script setup lang="ts" generic="V extends string | number | boolean">
import { nextTick } from "vue";

/** `locked`: why a value cannot be chosen for now. */
const props = defineProps<{
  options: readonly { readonly value: V; readonly text: string; readonly locked?: string }[];
}>();
const value = defineModel<V>({ required: true });
/** The list shows what is kept: a choice refused, or not confirmed yet, leaves it as it was. */
async function settle(e: Event): Promise<void> {
  const list = e.target as HTMLSelectElement;
  await nextTick();
  list.selectedIndex = props.options.findIndex((o) => o.value === value.value);
}
</script>

<template>
  <select v-model="value" class="set-select" :title="options.find((o) => o.locked)?.locked" @change="settle">
    <option v-for="o in options" :key="String(o.value)" :value="o.value" :disabled="!!o.locked">
      {{ o.text }}
    </option>
  </select>
</template>
