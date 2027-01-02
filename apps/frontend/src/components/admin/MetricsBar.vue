<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MetricsBar.vue — Metrics: the period, the length of a slot and the filters every chart follows, in one line that stays in view. -->
<script setup lang="ts">
import { METRICS_DIMENSIONS } from "@elpis/contracts";
import type { MetricsDimension, MetricsStep } from "@elpis/contracts";
import { computed } from "vue";

import { stepsOf } from "../../features/admin/activity";
import { useAdminDomain } from "../../features/admin/domain";
import { BY_NAMES } from "../../features/admin/metrics-views";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";
import CheckMenu from "./CheckMenu.vue";
import ChoiceBar from "./ChoiceBar.vue";
import PeriodChoice from "./PeriodChoice.vue";

const adm = useAdminDomain();
// Escape lets go of the filters.
useLayer(
  () => adm.activity.isFiltered,
  () => (adm.activity.filters = {}),
);
const STEPS: Readonly<Record<MetricsStep, TextKey>> = {
  hour: "admin:metrics.by_hour",
  day: "admin:metrics.by_day",
  week: "admin:metrics.by_week",
};
const live = computed(() => adm.activity.view === "live");
const steps = computed(() =>
  stepsOf(adm.activity.span.days).map((step) => ({ value: step, text: t(STEPS[step]) })),
);
const filters = computed(() =>
  METRICS_DIMENSIONS.map((by) => ({
    by,
    kept: adm.activity.filters[by],
    options: [
      { value: "", text: t("admin:metrics.all") },
      ...adm.metrics
        .choices(by)
        .filter(({ value }) => value)
        .map(({ value, name }) => ({ value, text: name })),
    ],
  })),
);
/** Keeps the page to a name, or to none. */
function choose(by: MetricsDimension, value: string): void {
  const kept = adm.metrics.choices(by).find((one) => value && one.value === value);
  if (adm.activity.filters[by]?.value !== kept?.value) adm.activity.keep(by, kept ?? null);
}
</script>

<template>
  <div class="ch-bar">
    <PeriodChoice live />
    <template v-if="!live">
      <span class="mt-when">
        <button
          type="button"
          class="mt-step"
          :title="t('admin:metrics.previous')"
          :aria-label="t('admin:metrics.previous')"
          @click="adm.activity.move(1)"
        >
          <i class="ph ph-caret-left" aria-hidden="true"></i>
        </button>
        <b v-if="adm.activity.view !== 'dates'" aria-live="polite">{{ adm.metrics.axis?.title }}</b>
        <button
          type="button"
          class="mt-step"
          :title="t('admin:metrics.next')"
          :aria-label="t('admin:metrics.next')"
          :disabled="!adm.activity.span.ago"
          @click="adm.activity.move(-1)"
        >
          <i class="ph ph-caret-right" aria-hidden="true"></i>
        </button>
      </span>
      <ChoiceBar
        v-if="steps.length > 1"
        class="mt-seg"
        role="group"
        :aria-label="t('admin:metrics.step')"
        :model-value="adm.activity.span.step"
        :options="steps"
        @update:model-value="adm.activity.step = $event"
      />
      <div v-if="adm.metrics.view !== 'server'" class="ch-filters">
        <CheckMenu
          v-for="f in filters"
          :key="f.by"
          single
          :class="{ 'is-kept': f.kept }"
          :label="t(BY_NAMES[f.by])"
          :words="f.kept?.name ?? t(BY_NAMES[f.by])"
          :options="f.options"
          :chosen="[f.kept?.value ?? '']"
          @toggle="choose(f.by, $event)"
        />
      </div>
    </template>
  </div>
</template>
