<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MetricsFigures.vue — Metrics › Overview: the main figures and how each one moved; the one pressed is that of the large chart. -->
<script setup lang="ts">
import type { MetricsMeasure } from "@elpis/contracts";

import { useAdminDomain } from "../../features/admin/domain";
import { helpOf } from "../../features/admin/measures";
import { t } from "../../platform/i18n";

const adm = useAdminDomain();
function choose(figure: MetricsMeasure): void {
  adm.metrics.chosen = { ...adm.metrics.chosen, figure };
}
</script>

<template>
  <div
    v-if="adm.metrics.figures.length"
    class="ch-figures"
    role="group"
    :aria-label="t('admin:metrics.measure')"
  >
    <button
      v-for="{ id, measure, text, change } in adm.metrics.figures"
      :key="id"
      type="button"
      :aria-pressed="adm.metrics.chosen.figure === id"
      :title="helpOf(measure) ?? t(measure.text)"
      @click="choose(id)"
    >
      <span>{{ t(measure.text) }}</span>
      <b>{{ text }}</b>
      <small
        v-if="change"
        :data-mood="change.mood || undefined"
        :title="t('admin:metrics.before', { value: change.before })"
      >
        <i
          v-if="change.up !== null"
          class="ph"
          :class="change.up ? 'ph-arrow-up' : 'ph-arrow-down'"
          aria-hidden="true"
        ></i
        >{{ change.text }}
      </small>
    </button>
  </div>
</template>
