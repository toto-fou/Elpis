<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/HomeService.vue — a service on one line of the home page: its name, which opens its page, how it is doing, its day and the figure of the hour read on the axis. -->
<script setup lang="ts">
import { computed, inject } from "vue";

import { AXIS } from "../../features/admin/activity";
import { useAdminDomain } from "../../features/admin/domain";
import { glued } from "../../features/admin/figures";
import type { Row } from "../../features/admin/measure-rows";
import type { PageAdmin } from "../../features/admin/registry";
import type { Status } from "../../features/admin/status";
import MeasureCurve from "./MeasureCurve.vue";
import StatusText from "./StatusText.vue";

const props = defineProps<{ page: PageAdmin; status: Status | null; row: Row | null }>();
const adm = useAdminDomain();
const { timeline, at } = inject(AXIS)!;
const figure = computed(() => props.row?.read(at.value));
const opens = computed(() => adm.adminCanOpen(props.page.id));
</script>

<template>
  <div class="mt-row" data-lane>
    <component
      :is="opens ? 'button' : 'span'"
      :type="opens ? 'button' : undefined"
      class="hm-name"
      @click="opens && adm.goAdminPage(page.id)"
    >
      <i class="ph" :class="page.icon" aria-hidden="true"></i><span>{{ page.label }}</span>
    </component>
    <StatusText v-if="status" :status="status" :title="status.text" /><span v-else></span>
    <template v-if="row && figure">
      <MeasureCurve
        :curve="row.curve"
        :label="`${page.label}, ${glued(row.read(null))}`"
        :elapsed="timeline.elapsed"
        :count="timeline.count"
      />
      <b class="mt-value">{{ figure[0] }}</b>
      <span class="mt-unit">{{ figure[1] }}</span>
    </template>
  </div>
</template>
