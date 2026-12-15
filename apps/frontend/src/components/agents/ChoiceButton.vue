<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/ChoiceButton.vue — choice button with a label only (detail in a tooltip): a tick is drawn when it is chosen. -->
<script setup lang="ts">
defineProps<{ label: string; active: boolean; hint?: string; disabled?: boolean }>();
defineEmits<{ choose: [] }>();
</script>

<template>
  <button
    type="button"
    class="inline-flex items-center justify-center gap-1.5 min-h-10 px-4 rounded-lg border text-[13.5px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-70"
    :class="
      active
        ? 'border-blue-500 bg-blue-50 text-blue-700'
        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
    "
    :aria-pressed="active ? 'true' : 'false'"
    :title="hint"
    :disabled="disabled"
    @click="$emit('choose')"
  >
    <i v-if="active" class="ph ph-check text-sm" aria-hidden="true"></i>{{ label }}
  </button>
</template>
