<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TimelineBoard.vue — console: the axis every curve of a page shares, in view while it scrolls; the pointer or the arrows read a slot on all of them at once, a click or Enter picks it. -->
<script setup lang="ts">
import { computed, provide, ref, toRef, useTemplateRef } from "vue";

import { AXIS } from "../../features/admin/activity";
import type { Timeline } from "../../features/admin/figures";
import { t } from "../../platform/i18n";

const props = defineProps<{
  timeline: Timeline;
  kept?: number | null;
  /** Periods that can be reached from this one; none: the axis stays where it is. */
  moves?: { readonly before: boolean; readonly after: boolean };
  pickable?: boolean;
}>();
const emit = defineEmits<{ pick: [slot: number]; move: [by: 1 | -1] }>();

const hovered = ref<number | null>(null);
const kept = computed(() => props.kept ?? null);
const at = computed(() => hovered.value ?? kept.value);
provide(AXIS, { timeline: toRef(props, "timeline"), hovered, kept, at });

const axis = useTemplateRef<HTMLElement>("axis");
/** Place of the axis on the screen, read once as the pointer comes in: reading it at each move would cost a layout. */
let lane: DOMRect | null = null;
function slotUnder(e: MouseEvent): number | null {
  if (!(e.target as Element).closest("[data-lane]")) return null;
  lane ??= axis.value!.getBoundingClientRect();
  const slot = Math.floor(((e.clientX - lane.left) / lane.width) * props.timeline.count);
  return slot >= 0 && slot < props.timeline.elapsed ? slot : null;
}
function leave(): void {
  hovered.value = null;
  lane = null;
}
function pick(slot: number | null): void {
  if (!props.pickable || slot === null) return;
  leave();
  emit("pick", slot);
}
function onClick(e: MouseEvent): void {
  if (!(e.target as Element).closest("button")) pick(slotUnder(e));
}
function onKey(e: KeyboardEvent): void {
  if (e.key === "Enter") return pick(at.value);
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const last = props.timeline.elapsed - 1;
  const from = at.value ?? (step > 0 ? -1 : last + 1);
  hovered.value = Math.min(last, Math.max(0, from + step));
}
</script>

<template>
  <div
    class="mt"
    :class="{ 'is-pickable': pickable }"
    :style="{ '--div': timeline.divisions }"
    @pointermove="hovered = slotUnder($event)"
    @pointerleave="leave"
    @click="onClick"
  >
    <div class="mt-head">
      <div class="mt-row mt-row--head">
        <slot name="heading"></slot>
        <span class="mt-when">
          <button
            v-if="moves"
            type="button"
            class="mt-step"
            :title="t('admin:metrics.previous')"
            :aria-label="t('admin:metrics.previous')"
            :disabled="!moves.before"
            @click="emit('move', 1)"
          >
            <i class="ph ph-caret-left" aria-hidden="true"></i>
          </button>
          <b aria-live="polite">{{
            at !== null ? timeline.full(at) : $slots["heading"] ? "" : timeline.title
          }}</b>
          <button
            v-if="moves"
            type="button"
            class="mt-step"
            :title="t('admin:metrics.next')"
            :aria-label="t('admin:metrics.next')"
            :disabled="!moves.after"
            @click="emit('move', -1)"
          >
            <i class="ph ph-caret-right" aria-hidden="true"></i>
          </button>
          <slot name="link"></slot>
        </span>
        <span
          ref="axis"
          class="mt-axis"
          :class="`mt-axis--${timeline.align}`"
          data-lane
          role="slider"
          tabindex="0"
          :aria-label="t('admin:metrics.axis')"
          aria-valuemin="0"
          :aria-valuemax="timeline.count - 1"
          :aria-valuenow="at ?? 0"
          :aria-valuetext="at === null ? timeline.title : timeline.full(at)"
          @keydown="onKey"
          @blur="leave"
        >
          <span v-for="(tick, i) in timeline.ticks" :key="i" :style="{ '--x': `${100 * tick.at}%` }">{{
            tick.text
          }}</span>
        </span>
        <slot name="columns">
          <span class="mt-peak">{{ t("admin:metrics.peak") }}</span>
        </slot>
      </div>
      <div class="mt-filters"><slot name="filters"></slot></div>
    </div>
    <slot></slot>
  </div>
</template>
