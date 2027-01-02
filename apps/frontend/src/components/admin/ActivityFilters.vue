<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ActivityFilters.vue — Activity pages: the hour and the filters the figures are kept to, each taken away by a click. -->
<script setup lang="ts">
import { METRICS_DIMENSIONS } from "@elpis/contracts";
import type { MetricsDimension } from "@elpis/contracts";

import { useAdminDomain } from "../../features/admin/domain";
import type { Timeline } from "../../features/admin/figures";
import { t } from "../../platform/i18n";
import { useLayer } from "../../utils/layers";

defineProps<{ timeline: Timeline }>();
const adm = useAdminDomain();
useLayer(() => adm.activity.slot !== null || adm.activity.isFiltered, adm.activity.release);
const ICONS: Readonly<Record<MetricsDimension, string>> = {
  user: "ph-user",
  origin: "ph-tag",
  model: "ph-cpu",
  tool: "ph-wrench",
};
</script>

<template>
  <button
    v-if="adm.activity.slot !== null"
    type="button"
    class="mt-token"
    :title="t('admin:metrics.remove')"
    @click="adm.activity.slot = null"
  >
    <i class="ph ph-clock" aria-hidden="true"></i>
    <span>{{ timeline.name(adm.activity.slot) }}</span>
    <i class="ph ph-x" aria-hidden="true"></i>
  </button>
  <template v-for="by in METRICS_DIMENSIONS" :key="by">
    <button
      v-if="adm.activity.filters[by]"
      type="button"
      class="mt-token"
      :title="t('admin:metrics.remove')"
      @click="adm.activity.keep(by, null)"
    >
      <i class="ph" :class="ICONS[by]" aria-hidden="true"></i>
      <span>{{ adm.activity.filters[by].name }}</span>
      <i class="ph ph-x" aria-hidden="true"></i>
    </button>
  </template>
</template>
