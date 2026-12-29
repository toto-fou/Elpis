<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/FileChip.vue — what a chip shows of a file: its icon, its name, its type and how long it is. -->
<script setup lang="ts">
import { computed } from "vue";

import { fileMeta } from "../../../features/editor/file-meta";

const { name, extent } = defineProps<{ name: string; extent: string }>();
const meta = computed(() => fileMeta(name));
</script>

<template>
  <div class="flex-1 flex items-center justify-center pt-3">
    <i class="ph text-2xl" :class="[meta.icon, meta.color]"></i>
  </div>
  <div class="px-2 pt-1.5">
    <span
      class="block text-[10px] font-medium text-slate-800 leading-tight truncate text-center"
      :title="name"
      >{{ (name.split("/").pop() ?? "").replace(/\.[^.]+$/, "") }}</span
    >
  </div>
  <div class="flex items-center justify-between px-2 pb-1.5 pt-1">
    <span class="text-[10px] font-medium uppercase text-slate-500">{{ name.split(".").pop() }}</span>
    <span v-if="extent" class="text-[9px] text-slate-400 font-mono">{{ extent }}</span>
  </div>
</template>
