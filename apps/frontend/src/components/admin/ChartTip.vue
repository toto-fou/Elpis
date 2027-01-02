<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ChartTip.vue — Metrics: what the point under the pointer says, beside it and always inside the window. -->
<script setup lang="ts">
import { nextTick, ref, useTemplateRef, watch } from "vue";

import { hueColor } from "../../features/admin/charts";
import type { Tip } from "../../features/admin/charts";

const props = defineProps<{ tip: Tip | null }>();
const AWAY = 16;
const EDGE = 8;
const box = useTemplateRef<HTMLElement>("box");
const at = ref("");
watch(
  () => props.tip,
  async (tip) => {
    await nextTick();
    if (!tip || !box.value) return;
    const { offsetWidth: width, offsetHeight: height } = box.value;
    const { innerWidth, innerHeight } = globalThis;
    const right = tip.x + AWAY;
    const x = right + width + EDGE > innerWidth ? Math.max(EDGE, tip.x - AWAY - width) : right;
    const y = Math.max(EDGE, Math.min(tip.y - height / 2, innerHeight - height - EDGE));
    at.value = `${x}px ${y}px`;
  },
);
</script>

<template>
  <Teleport to="body">
    <div v-if="tip" ref="box" class="ch-tip" role="tooltip" :style="{ translate: at }">
      <b>{{ tip.title }}</b>
      <div v-for="(line, i) in tip.lines" :key="i">
        <i
          :class="{ 'is-dashed': line.dashed }"
          :style="{ '--c': line.hue ? hueColor(line.hue) : 'transparent' }"
        ></i>
        <span>{{ line.name }}</span>
        <strong>{{ line.value }}</strong>
      </div>
      <small v-if="tip.hint">{{ tip.hint }}</small>
    </div>
  </Teleport>
</template>
