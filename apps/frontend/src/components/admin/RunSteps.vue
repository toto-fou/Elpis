<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/RunSteps.vue — Activity › Runs: where the time of a run went, each step placed on its duration, then its id and the way to its whole timeline. -->
<script setup lang="ts">
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { glued, megabytes, seconds } from "../../features/admin/figures";
import { stepsOf } from "../../features/admin/runs";
import type { RunTimeline } from "../../features/admin/runs";
import { t } from "../../platform/i18n";

/** `read`: the timeline, or why it could not be read; `failure`: why the run failed. */
const props = defineProps<{ read: RunTimeline | string | undefined; failure: string }>();
const adm = useAdminDomain();
const timeline = computed(() => (typeof props.read === "object" ? props.read : null));
const run = computed(() => timeline.value?.run);

const steps = computed(() => {
  const all = timeline.value ? stepsOf(timeline.value, props.failure) : [];
  const total = all.reduce((sum, step) => sum + step.seconds, 0) || 1;
  let from = 0;
  return all.map((step) => {
    const place = { left: `${(100 * from) / total}%`, width: `${(100 * step.seconds) / total}%` };
    from += step.seconds;
    return { ...step, figure: seconds(step.seconds), place };
  });
});
</script>

<template>
  <p v-if="typeof read === 'string'" class="mt-empty">{{ read }}</p>
  <div v-for="(step, i) in steps" :key="i" class="mt-row mt-row--step" :class="{ 'is-failure': step.failed }">
    <span class="mt-name">{{ step.name }}</span>
    <b class="mt-value">{{ step.figure[0] }}</b>
    <span class="mt-unit">{{ step.figure[1] }}</span>
    <span class="mt-span" aria-hidden="true"><i :style="step.place"></i></span>
    <span class="mt-detail" :title="step.detail">{{ step.detail }}</span>
  </div>
  <div v-if="run" class="mt-foot">
    <code>{{ run.id }}</code>
    <button
      type="button"
      class="adm-btn adm-btn--icon"
      :title="t('admin:runs.copy_id')"
      :aria-label="t('admin:runs.copy_id')"
      @click="adm.copyToClipboard(run.id)"
    >
      <i class="ph ph-copy" aria-hidden="true"></i>
    </button>
    <span>{{ run.model }}</span>
    <span v-if="run.sandbox_mem_peak_mb">{{
      t("admin:runs.sandbox_peak", { size: glued(megabytes(run.sandbox_mem_peak_mb)) })
    }}</span>
    <button type="button" class="adm-link" @click="adm.showRunDetails(run.id, [run.id], { admin: true })">
      {{ t("admin:runs.whole_timeline") }}
    </button>
  </div>
</template>
