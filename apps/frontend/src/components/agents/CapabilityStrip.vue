<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/CapabilityStrip.vue — fixed strip of five cells (Read, Edit, Terminal, Git, Web): granted in blue, absent dashed, padlock in read-only mode. -->
<script setup lang="ts">
import type { AgentStrip, CellState } from "../../features/agents/page";

defineProps<{ strip: AgentStrip }>();

// Literal table: each class is written in full for the generated stylesheet.
const CELL_CLASSES: Readonly<Record<CellState, string>> = {
  oui: "bg-blue-50 text-blue-700 border border-blue-200",
  non: "border border-dashed border-slate-300 text-slate-500",
  verrou: "bg-slate-100 text-slate-600 border border-slate-200",
};
</script>

<template>
  <span class="inline-flex items-center gap-1" data-agent-capacites>
    <span class="sr-only">{{ strip.srText }}</span>
    <span
      v-for="c in strip.cells"
      :key="c.key"
      class="w-6 h-6 rounded-md inline-flex items-center justify-center shrink-0"
      :class="CELL_CLASSES[c.state]"
      :title="c.title"
      aria-hidden="true"
      :data-capacite="c.key"
      :data-etat="c.state"
    >
      <i class="ph text-[13px]" :class="c.icon" aria-hidden="true"></i>
    </span>
  </span>
</template>
