<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/MemoryOrigin.vue — when and where a note was written, with a link to its chat. -->
<script setup lang="ts">
import { computed } from "vue";

import type { MemoryKind, MemoryView } from "../../features/settings/memory";
import { t } from "../../platform/i18n";

const props = defineProps<{ memory: MemoryView; kind: MemoryKind; index: number }>();
const origin = computed(() => props.memory.memoryOrigin(props.kind, props.index));
</script>

<template>
  <div v-if="origin" class="mem-origin" data-mem-origin>
    {{ origin.date }} ·
    <button
      v-if="origin.canOpen"
      type="button"
      class="mem-origin-link"
      :title="t('settings:memory.open_chat', { label: origin.label })"
      @click="memory.openMemoryOrigin(kind, index)"
    >
      {{ origin.label }}
    </button>
    <span v-else>{{ origin.label }}</span>
  </div>
</template>
