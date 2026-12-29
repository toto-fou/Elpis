<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleRow.vue — setting row of a console card: label with its help, then the control; read by admin-fields.mts. -->
<script setup lang="ts">
/** `bare`: label straight in the row, its help as a tooltip only (a row without help is bare); `mono`: label in monospace. The slot may render after the change list, which looks for the fields: one under a condition stays in a plain row. */
const props = defineProps<{ label: string; hint?: string; for?: string; bare?: boolean; mono?: boolean }>();
</script>

<template>
  <div class="adm-row">
    <component
      :is="props.for ? 'label' : 'span'"
      v-if="bare || !hint"
      class="adm-row__label"
      :for="props.for"
      :title="hint"
    >
      {{ label }}
    </component>
    <div v-else>
      <component
        :is="props.for ? 'label' : 'span'"
        class="adm-row__label"
        :class="{ 'font-mono': mono }"
        :title="hint"
        :for="props.for"
      >
        {{ label }}
      </component>
      <span class="sr-only">{{ hint }}</span>
    </div>
    <slot></slot>
  </div>
</template>
