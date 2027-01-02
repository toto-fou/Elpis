<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleRow.vue — row of a console card: its words (their detail in the tooltip), then a control, an action or a state. -->
<script setup lang="ts">
import { useId } from "vue";

/** `for`: id of the only control; without it the label names what the row holds. */
const props = defineProps<{ label: string; hint?: string; for?: string }>();
const own = useId();
const id = (part: string): string => `${props.for ?? own}-${part}`;
</script>

<template>
  <div
    class="adm-row"
    :role="props.for ? undefined : 'group'"
    :aria-labelledby="props.for ? undefined : id('label')"
    :aria-describedby="hint && !props.for ? id('hint') : undefined"
  >
    <component
      :is="props.for ? 'label' : 'span'"
      :id="id('label')"
      class="adm-row__label"
      :for="props.for"
      :title="hint"
    >
      {{ label }}
    </component>
    <div class="sv-control">
      <span v-if="hint" :id="id('hint')" class="sr-only">{{ hint }}</span>
      <slot></slot>
    </div>
  </div>
</template>
