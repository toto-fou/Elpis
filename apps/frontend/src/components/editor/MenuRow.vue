<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/MenuRow.vue — row of the classic editor menu: icon, label, then a tick when active or the shortcut. -->
<script setup lang="ts">
defineProps<{ icon: string; label: string; active?: boolean; keys?: string; tone?: string }>();
</script>

<template>
  <button
    role="menuitem"
    class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
    :class="tone || (active ? 'text-blue-400 bg-blue-500/10' : 'text-slate-300 hover:bg-white/5')"
  >
    <i class="ph text-sm shrink-0" :class="icon"></i>
    <span class="flex-1">{{ label }}</span>
    <i v-if="active" class="ph ph-check text-[10px]"></i>
    <kbd v-else-if="keys" class="text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
      keys
    }}</kbd>
  </button>
</template>
