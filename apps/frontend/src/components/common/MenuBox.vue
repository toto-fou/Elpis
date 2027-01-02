<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/MenuBox.vue — box of a menu row, ticked or empty; the row itself tells its state to assistive tools. -->
<script setup lang="ts">
defineProps<{ checked: boolean }>();
</script>

<template>
  <span
    class="w-4 h-4 rounded border flex items-center justify-center shrink-0"
    :class="checked ? 'bg-blue-600 border-blue-600' : 'border-current text-slate-400'"
    aria-hidden="true"
  >
    <i v-if="checked" class="ph ph-check text-[color:var(--accent-fg)] text-[10px]"></i>
  </span>
</template>
