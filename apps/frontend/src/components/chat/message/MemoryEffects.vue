<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/MemoryEffects.vue — memory writes in a row: one line, each write under it on click; a single write keeps its own line. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import type { EffectLine } from "../../../features/chat/message/types";
import { t } from "../../../platform/i18n";
import LiveLabel from "../../common/LiveLabel.vue";
import MemoryEffect from "./MemoryEffect.vue";

const props = defineProps<{ lines: readonly EffectLine[] }>();
const open = ref(false);
const running = computed(() => props.lines.find((l) => l.running));
const saved = computed(() => props.lines.filter((l) => !l.error && !l.full));
const failures = computed(() => props.lines.length - saved.value.length);
const label = computed(() => {
  if (running.value) return running.value.label;
  if (!saved.value.length) return props.lines[0]!.label;
  const labels = new Set(saved.value.map((l) => l.label));
  return labels.size === 1 ? [...labels][0]! : t("chat:message.memory.done.replace");
});
</script>

<template>
  <div v-if="lines.length" class="elpis-effects" data-effects>
    <MemoryEffect v-if="lines.length === 1" :line="lines[0]!" />
    <div
      v-else
      class="elpis-effect"
      :class="{ 'is-error': !running && !saved.length, 'is-open': open }"
      data-effect-group
    >
      <button
        type="button"
        class="elpis-effect-head"
        :aria-expanded="open ? 'true' : 'false'"
        @click="open = !open"
      >
        <i class="ph ph-brain elpis-effect-ico" aria-hidden="true"></i>
        <LiveLabel class="elpis-effect-label" :live="!!running" :text="label" />
        <span class="elpis-effect-title">{{
          t("chat:message.memory_effect.notes", { count: lines.length })
        }}</span>
        <span v-if="failures" class="elpis-effect-tag">{{
          t("chat:message.block.failures", { count: failures })
        }}</span>
        <i class="ph ph-caret-right elpis-effect-caret" aria-hidden="true"></i>
      </button>
      <div v-if="open" class="elpis-effect-body">
        <MemoryEffect v-for="line in lines" :key="line.key" :line="line" />
      </div>
    </div>
  </div>
</template>
