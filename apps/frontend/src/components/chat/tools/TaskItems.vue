<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/tools/TaskItems.vue — the tasks of a list with their status; the one in progress turns only in the current list. -->
<script setup lang="ts">
import type { SessionTask } from "../../../features/chat/tools/types";

defineProps<{ tasks: readonly SessionTask[]; live?: boolean }>();
</script>

<template>
  <ul class="space-y-1.5 text-xs">
    <li v-for="(task, i) in tasks" :key="i" class="flex items-start gap-2" :data-task-status="task.status">
      <i
        class="ph text-sm mt-0.5 shrink-0"
        :class="{
          'ph-circle text-slate-400': task.status === 'pending',
          'ph-circle-notch text-blue-600': task.status === 'in_progress',
          'animate-spin motion-reduce:animate-none': live && task.status === 'in_progress',
          'ph-check text-emerald-600': task.status === 'completed',
          'ph-x text-slate-400': task.status === 'cancelled',
        }"
        aria-hidden="true"
      ></i>
      <span
        class="min-w-0 break-words"
        :class="{
          'text-slate-700': task.status === 'pending',
          'text-slate-900 font-medium': task.status === 'in_progress',
          'text-slate-500 line-through': task.status === 'completed' || task.status === 'cancelled',
        }"
        >{{ task.content }}</span
      >
    </li>
  </ul>
</template>
