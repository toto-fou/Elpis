<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/MessageEffects.vue — message effects outside the container: memory writes, expandable (detail, undo, manage). -->
<script setup lang="ts">
import { computed } from "vue";

import { THREAD_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import type { MessageEntry } from "../../../features/chat/message/types";
import MemoryEffect from "./MemoryEffect.vue";

const props = defineProps<{ entry: MessageEntry }>();
const thread = useDomain(THREAD_DOMAIN_KEY);
const lines = computed(() => thread.effectLinesFor(props.entry.msg, props.entry.idx));
</script>

<template>
  <div v-if="lines.length" class="elpis-effects" data-effects aria-live="polite">
    <template v-for="line in lines" :key="line.key">
      <MemoryEffect v-if="line.kind === 'memory'" :line="line" />
    </template>
  </div>
</template>
