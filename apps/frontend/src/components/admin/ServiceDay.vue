<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ServiceDay.vue — what a service did today, hour by hour, above its settings. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { DAY_ROWS } from "../../features/admin/measures";
import { PAGE_RUNS } from "../../features/admin/today";
import { t } from "../../platform/i18n";
import MeasureRow from "./MeasureRow.vue";
import TimelineBoard from "./TimelineBoard.vue";
import TimelineZone from "./TimelineZone.vue";

const adm = useAdminDomain();
const page = adm.adminTab;
</script>

<template>
  <!-- Its place is kept until the figures come. -->
  <div class="mt-day" :style="{ '--lines': DAY_ROWS[page]?.length }">
    <TimelineBoard v-if="adm.today.timeline" :timeline="adm.today.timeline" class="mt--single mt--alone">
      <template #link>
        <button
          type="button"
          class="adm-link"
          @click="adm.openActivity('metrics', 'day', PAGE_RUNS[page]?.origin)"
        >
          {{ t("admin:nav.pages.metrics.label") }}
        </button>
      </template>
      <TimelineZone><MeasureRow v-for="row in adm.today.rows" :key="row.id" :row="row" /></TimelineZone>
    </TimelineBoard>
  </div>
</template>
