<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PeriodChoice.vue — Activity pages: the period, as the last days or between two dates; `live`: the last minutes too. -->
<script setup lang="ts">
import { computed } from "vue";

import { VIEWS } from "../../features/admin/activity";
import { useAdminDomain } from "../../features/admin/domain";
import { dayBefore } from "../../features/admin/figures";
import type { MetricsView } from "../../features/admin/figures";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import ChoiceBar from "./ChoiceBar.vue";

const props = defineProps<{ live?: boolean }>();
const adm = useAdminDomain();
const NAMES: Readonly<Record<MetricsView, TextKey>> = {
  live: "admin:metrics.live",
  day: "admin:metrics.day",
  week: "admin:metrics.week",
  month: "admin:metrics.month",
  dates: "admin:metrics.dates",
};
const options = VIEWS.filter((view) => props.live || view !== "live").map((view) => ({
  value: view,
  text: t(NAMES[view]),
}));
/** The lists have no live view: they show the days it stands for. */
const shown = computed({
  get: () => (adm.activity.view === "live" && !props.live ? "week" : adm.activity.view),
  set: (view) => adm.activity.show(view),
});
const last = computed(() => dayBefore(adm.activity.today, adm.activity.span.ago));
const first = computed(() => dayBefore(last.value, adm.activity.span.days - 1));
/** A date being typed is not one yet, nor is the year 0002 on its way to 2026. */
function choose(event: Event, other: string): void {
  const { value } = event.target as HTMLInputElement;
  if (value >= "2000") adm.activity.between(value, other);
}
</script>

<template>
  <ChoiceBar
    v-model="shown"
    class="mt-seg"
    role="group"
    :aria-label="t('admin:common.period')"
    :options="options"
  />
  <span v-if="shown === 'dates' && adm.activity.today" class="mt-dates">
    <input
      type="date"
      class="set-input"
      :aria-label="t('admin:security_log.export.from')"
      :value="first"
      :max="last"
      @change="choose($event, last)"
    />
    <span aria-hidden="true">–</span>
    <input
      type="date"
      class="set-input"
      :aria-label="t('admin:security_log.export.to')"
      :value="last"
      :min="first"
      :max="adm.activity.today"
      @change="choose($event, first)"
    />
  </span>
</template>
