<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ConsoleCardHead.vue — head of a console card: icon, title and its help, then the card's own actions. -->
<script setup lang="ts">
/** `visible`: the help is written under the title, not only read aloud. */
defineProps<{ icon: string; title: string; hint?: string; visible?: boolean }>();
</script>

<template>
  <header class="adm-card__head">
    <i :class="`ph ${icon} adm-card__icon`" aria-hidden="true"></i>
    <div>
      <h3 class="adm-card__title">{{ title }}</h3>
      <p v-if="visible" class="adm-card__hint">{{ hint }}</p>
      <span v-else-if="hint" class="sr-only">{{ hint }}</span>
      <template v-else></template>
    </div>
    <slot></slot>
  </header>
</template>
