<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/SwitchRow.vue — switch row of a Settings tab: icon, title, help (the slot goes under it), hidden checkbox and track. -->
<script setup lang="ts">
defineProps<{ icon: string; label: string; help?: string; disabled?: boolean }>();
defineEmits<{ change: [event: Event] }>();
const on = defineModel<boolean>();
</script>

<template>
  <label class="set-row cursor-pointer hover:bg-white/60 transition-colors">
    <i :class="['ph', icon, 'text-slate-400 text-lg w-5']"></i>
    <div v-if="help" class="flex-1 min-w-0">
      <div class="text-sm text-slate-800">{{ label }}</div>
      <div class="text-xs text-slate-500">{{ help }}</div>
      <slot></slot>
    </div>
    <div v-else class="flex-1 min-w-0 text-sm text-slate-800">{{ label }}</div>
    <div class="relative inline-flex items-center shrink-0">
      <input
        v-model="on"
        type="checkbox"
        class="sr-only peer"
        :disabled="disabled"
        @change="$emit('change', $event)"
      />
      <div class="set-switch-track peer-checked:bg-blue-600 peer-checked:border-blue-600"></div>
    </div>
  </label>
</template>
