<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/A11yAnnouncer.vue — the single sr-only region for announcements to screen readers. -->
<script setup lang="ts">
const props = defineProps<{ text: string; assertive: boolean }>();
</script>

<template>
  <div
    id="elpis-announcer"
    class="sr-only"
    :aria-live="props.assertive ? 'assertive' : 'polite'"
    aria-atomic="true"
    v-text="props.text"
  ></div>
</template>
