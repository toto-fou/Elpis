<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TimelineZone.vue — console: rows of curves under a shared axis, the slot kept and the one under the pointer drawn across them. -->
<script setup lang="ts">
import { inject } from "vue";

import { AXIS } from "../../features/admin/activity";

const { timeline, hovered, kept } = inject(AXIS)!;
/** Percent of the width of a mark, which spans the curves. */
const shift = (slots: number): string => `${(100 * slots) / timeline.value.count}%`;
</script>

<template>
  <div class="mt-zone">
    <slot></slot>
    <div class="mt-row mt-marks" aria-hidden="true">
      <span class="mt-lane">
        <i v-if="kept !== null" class="mt-band" :style="{ width: shift(1), left: shift(kept) }"></i>
        <i v-if="hovered !== null" class="mt-cursor" :style="{ translate: shift(hovered + 0.5) }"></i>
      </span>
    </div>
  </div>
</template>
