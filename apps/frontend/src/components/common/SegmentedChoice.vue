<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/SegmentedChoice.vue — one choice among a few, side by side; `labelledby`: id of the text that names it. -->
<script setup lang="ts" generic="T extends string">
const { options, label, labelledby } = defineProps<{
  options: readonly T[];
  label: (option: T) => string;
  labelledby: string;
}>();
const chosen = defineModel<T>({ required: true });
</script>

<template>
  <div class="adm-seg" role="radiogroup" :aria-labelledby="labelledby">
    <button
      v-for="o in options"
      :key="o"
      type="button"
      role="radio"
      class="adm-seg__btn"
      :class="{ 'is-active': chosen === o }"
      :aria-checked="chosen === o ? 'true' : 'false'"
      @click="chosen = o"
    >
      {{ label(o) }}
    </button>
  </div>
</template>
