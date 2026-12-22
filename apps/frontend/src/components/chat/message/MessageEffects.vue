<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/MessageEffects.vue — message effects outside the container: last update of the task list, memory writes, expandable. -->
<script setup lang="ts">
import { computed } from "vue";

import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { isTasks } from "../../../features/chat/message/effects";
import type { MessageEntry } from "../../../features/chat/message/types";
import MemoryEffect from "./MemoryEffect.vue";
import TaskEffect from "./TaskEffect.vue";

const props = defineProps<{ entry: MessageEntry }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const lines = computed(() => thread.effectLinesFor(props.entry.msg, props.entry.idx));
const taskSteps = computed(() => (props.entry.msg.toolSteps ?? []).filter(isTasks));
</script>

<template>
  <TaskEffect v-if="taskSteps.length" :step="taskSteps.at(-1)!" :first="taskSteps.length === 1" />
  <div v-if="lines.length" class="elpis-effects" data-effects aria-live="polite">
    <template v-for="line in lines" :key="line.key">
      <MemoryEffect v-if="line.kind === 'memory'" :line="line" />
    </template>
  </div>
</template>
