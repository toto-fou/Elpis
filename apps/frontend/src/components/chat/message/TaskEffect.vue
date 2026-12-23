<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/TaskEffect.vue — one update of the task list in the chat: a line, the list at that moment on click. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import { taskUpdate } from "../../../features/chat/message/task-update";
import type { ToolStep } from "../../../features/chat/tools/types";
import LiveLabel from "../../common/LiveLabel.vue";
import TaskItems from "../tools/TaskItems.vue";

const props = defineProps<{ step: ToolStep; first: boolean }>();
const line = computed(() => taskUpdate(props.step, props.first));
const open = ref(false);
</script>

<template>
  <div class="elpis-effects">
    <div class="elpis-effect" :class="{ 'is-error': line.error, 'is-open': open }" data-effect-tasks>
      <button
        type="button"
        class="elpis-effect-head"
        :disabled="!line.tasks.length"
        :aria-expanded="open ? 'true' : 'false'"
        @click="open = !open"
      >
        <i class="ph ph-list-checks elpis-effect-ico" aria-hidden="true"></i>
        <LiveLabel class="elpis-effect-label" :live="line.running" :text="line.label" />
        <span v-if="line.subject" class="elpis-effect-title">{{ line.subject }}</span>
        <i v-if="line.tasks.length" class="ph ph-caret-right elpis-effect-caret" aria-hidden="true"></i>
      </button>
      <div v-if="open" class="elpis-effect-body">
        <TaskItems :tasks="line.tasks" />
      </div>
    </div>
  </div>
</template>
