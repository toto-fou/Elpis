<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/ToolRow.vue — ticked row of the Tools tab (category or MCP server): ticked box drawn, detail in a tooltip. -->
<script setup lang="ts">
defineProps<{ label: string; checked: boolean; icon?: string; hint?: string }>();
defineEmits<{ toggle: [] }>();
</script>

<template>
  <label
    class="relative flex items-center gap-2.5 min-h-11 px-3 py-1.5 rounded-lg border border-slate-200 bg-white cursor-pointer hover:bg-slate-50 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-500"
    :title="hint"
  >
    <input type="checkbox" class="sr-only peer" :checked="checked" @change="$emit('toggle')" />
    <span
      class="w-4 h-4 rounded border flex items-center justify-center shrink-0"
      :class="checked ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 bg-white'"
      aria-hidden="true"
    >
      <i v-if="checked" class="ph ph-check text-[11px]"></i>
    </span>
    <i v-if="icon" class="ph text-base text-slate-500 shrink-0" :class="icon" aria-hidden="true"></i>
    <span class="min-w-0 truncate text-[13.5px] font-semibold text-slate-800">{{ label }}</span>
  </label>
</template>
