<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/MetricsChoice.vue — Metrics › Overview and Explorer: what the large chart shows, what cuts it, its shape, and whether the period before is drawn. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { choiceOf, CHOICES } from "../../features/admin/measures";
import type { Choice } from "../../features/admin/measures";
import { BY_NAMES } from "../../features/admin/metrics-views";
import type { By } from "../../features/admin/metrics-views";
import { t } from "../../platform/i18n";
import ChoiceBar from "./ChoiceBar.vue";
import ChoiceList from "./ChoiceList.vue";

const adm = useAdminDomain();
const exploring = computed(() => adm.metrics.view === "explore");
const shown = computed(
  () => adm.activity.view !== "live" && ["overview", "explore"].includes(adm.metrics.view),
);
const GROUPS = Map.groupBy(CHOICES, ({ section }) => section);
const nameOf = ({ measure, under }: Choice): string =>
  under ? `${t(under)} › ${t(measure.text)}` : t(measure.text);

const by = computed({
  get: () => adm.metrics.by,
  set: (next: By) => {
    if (exploring.value) adm.metrics.explored = { ...adm.metrics.explored, by: next };
    else adm.metrics.chosen = { ...adm.metrics.chosen, by: next };
  },
});
const bys = computed(() => adm.metrics.bys.map((value) => ({ value, text: t(BY_NAMES[value]) })));
const figure = computed({
  get: () => adm.metrics.explored.figure,
  set: (next) => (adm.metrics.explored = { ...adm.metrics.explored, figure: next }),
});
/** A level is always a line. */
const level = computed(() => !!choiceOf(figure.value).measure.level);
const line = computed({
  get: () => level.value || adm.metrics.explored.line,
  set: (next) => (adm.metrics.explored = { ...adm.metrics.explored, line: next }),
});
const shapes = computed(() => [
  {
    value: false,
    text: t("admin:metrics.bars"),
    ...(level.value && { locked: t("admin:metrics.level_help") }),
  },
  { value: true, text: t("admin:metrics.curve") },
]);
</script>

<template>
  <div v-if="shown" class="ch-choice">
    <label v-if="exploring">
      <span>{{ t("admin:metrics.measure") }}</span>
      <select v-model="figure" class="set-select" :title="adm.metrics.help">
        <optgroup v-for="[section, choices] in GROUPS" :key="section" :label="t(section)">
          <option v-for="choice in choices" :key="choice.measure.id" :value="choice.measure.id">
            {{ nameOf(choice) }}
          </option>
        </optgroup>
      </select>
    </label>
    <label>
      <span>{{ t("admin:metrics.cut_by") }}</span>
      <ChoiceList v-model="by" :options="bys" />
    </label>
    <ChoiceBar
      v-if="exploring"
      v-model="line"
      class="mt-seg"
      role="group"
      :aria-label="t('admin:metrics.shape')"
      :options="shapes"
    />
    <label v-if="by === ''" class="ch-compared">
      <input v-model="adm.metrics.compared" type="checkbox" />{{ t("admin:metrics.previous") }}
    </label>
  </div>
</template>
