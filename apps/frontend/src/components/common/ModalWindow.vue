<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/common/ModalWindow.vue — shell of a large window, inside the caller's "modal" transition: backdrop (a click on it closes), white card with the size and layout classes of `card`. -->
<script setup lang="ts">
defineProps<{ card: string }>();
defineEmits<{ close: [event: MouseEvent] }>();
</script>

<template>
  <div
    data-a11y-modal
    role="dialog"
    aria-modal="true"
    class="fixed inset-0 z-[6000] flex items-center justify-center bg-slate-900/80 p-4"
    @click.self="$emit('close', $event)"
  >
    <div class="bg-white rounded-2xl shadow-2xl ring-1 ring-slate-200 w-full" :class="card">
      <slot></slot>
    </div>
  </div>
</template>
