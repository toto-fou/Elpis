<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioHoverFrame.vue — frame and label of the hovered element, drawn once above the boxes: a hover only re-renders this frame. -->
<script setup lang="ts">
import { computed } from "vue";

import { useStudioDomain } from "../../features/studio/domain";

const sd = useStudioDomain();
const hovered = computed(() => sd.studioOverlayElements.filter((el) => el.id === sd.hoveredElementId));
</script>

<template>
  <g style="pointer-events: none">
    <template v-for="el in hovered" :key="el.id">
      <rect
        :x="el.box[0]"
        :y="el.box[1]"
        :width="el.box[2] - el.box[0]"
        :height="el.box[3] - el.box[1]"
        fill="none"
        :stroke="el.id === sd.selectedElementId ? 'var(--accent)' : 'var(--warn-soft)'"
        stroke-width="4"
        vector-effect="non-scaling-stroke"
      ></rect>
      <text
        :x="el.box[0]"
        :y="Math.max(12, el.box[1] - 4)"
        :font-size="Math.max(11, (sd.studioFrame.imgH || 1000) / 55)"
        fill="#f59e0b"
        style="paint-order: stroke; stroke: #fff; stroke-width: 3px"
      >
        {{ sd.elementDisplay(el) }}
      </text>
    </template>
  </g>
</template>
