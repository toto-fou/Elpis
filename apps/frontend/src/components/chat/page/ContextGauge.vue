<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ContextGauge.vue — context window usage in the composer row, in the shape chosen in Settings: block that fills, percentage alone, or ring; ⚠ sign and amber from the alert threshold. -->
<script setup lang="ts">
import { computed } from "vue";

import type { ContextChip } from "../../../features/chat/page/chips";
import { CONTEXT_THRESHOLD } from "../../../features/chat/page/chips";
import type { ContextDisplay } from "../../../features/settings/chat-display";
import { t } from "../../../platform/i18n";

const props = defineProps<{ context: ContextChip; shape: ContextDisplay; narrow?: boolean }>();

const alert = computed(() => props.context.pct >= CONTEXT_THRESHOLD);
// Block fill: visible as soon as one token occupies the window.
const width = computed(() => {
  const part = props.context.part;
  return part > 0 ? Math.max(6, part * 100) + "%" : "0%";
});
// 14 px ring: a circle of radius 5.5 whose stroke covers the used share.
const RADIUS = 5.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const stroke = computed(() => {
  const part = Math.min(1, Math.max(0, props.context.part));
  return `${(part * CIRCUMFERENCE).toFixed(2)} ${CIRCUMFERENCE.toFixed(2)}`;
});
</script>

<template>
  <span
    class="elpis-jauge-contexte relative inline-flex items-center gap-1 h-5 text-xs font-medium tabular-nums text-slate-600 overflow-hidden select-none"
    :class="[
      shape === 'fill' ? 'px-2 rounded border border-slate-200' : 'px-1',
      alert ? 'is-alerte' : '',
      'is-' + shape,
    ]"
    :title="context.title"
    role="meter"
    :aria-label="t('chat:page.context_gauge.label')"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="context.pct"
    data-puce-contexte
  >
    <span
      v-if="shape === 'fill'"
      class="elpis-jauge-contexte__plein absolute inset-y-0 left-0"
      :style="{ width: width }"
      aria-hidden="true"
      data-jauge-contexte
    ></span>
    <svg
      v-else-if="shape === 'ring'"
      class="elpis-jauge-contexte__anneau relative shrink-0"
      width="14"
      height="14"
      viewBox="0 0 14 14"
      aria-hidden="true"
      data-jauge-contexte
    >
      <circle cx="7" cy="7" :r="RADIUS" fill="none" stroke-width="2" class="piste" />
      <circle
        cx="7"
        cy="7"
        :r="RADIUS"
        fill="none"
        stroke-width="2"
        stroke-linecap="round"
        class="arc"
        :stroke-dasharray="stroke"
        transform="rotate(-90 7 7)"
      />
    </svg>
    <i v-if="alert" class="ph ph-warning relative text-[12px]" aria-hidden="true"></i>
    <span :class="narrow || shape !== 'fill' ? 'sr-only' : 'relative'">{{
      t("chat:page.context_gauge.label") + " "
    }}</span>
    <span class="relative">{{ t("chat:page.context_gauge.percent", { pct: context.pct }) }}</span>
  </span>
</template>
