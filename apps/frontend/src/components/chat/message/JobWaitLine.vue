<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/message/JobWaitLine.vue — in place of the footer of a bubble waiting to wake: "Waiting for …" and the job clock (server time) while it runs, then "Resuming…" until it resumes. -->
<script setup lang="ts">
import { computed } from "vue";

import type { ResumeJob } from "@elpis/contracts";

import { isJobActive, triggerLabel } from "../../../features/chat/jobs/format";
import { useClock } from "../../../features/chat/jobs/clock";
import { jobClock } from "../../../features/chat/message/background-tasks";
import { t } from "../../../platform/i18n";

const props = defineProps<{ jobs: readonly ResumeJob[] }>();

const active = computed(() => props.jobs.filter(isJobActive));
const now = useClock(() => active.value.length > 0);
const namesOf = (jobs: readonly ResumeJob[]): string =>
  jobs.map((j) => t("chat:message.job_wait.job_name", { name: j.label || j.command })).join(", ");
const clock = computed(() => {
  const starts = active.value.flatMap((j) => (j.started_at == null ? [] : [j.started_at]));
  return starts.length ? jobClock(now.value - Math.min(...starts)) : "";
});
const title = computed(() =>
  active.value.length
    ? t("chat:message.job_wait.wake_on", {
        triggers: [...new Set(active.value.flatMap((j) => j.wake_on.map(triggerLabel)))].join(", "),
      })
    : t("chat:message.job_wait.wake_by", { names: namesOf(props.jobs) }),
);
</script>

<template>
  <div
    class="mt-2 flex items-center gap-1.5 text-[12px] text-slate-500 select-none"
    :title="title"
    data-attente-job
    :data-reprise="active.length ? undefined : ''"
  >
    <i
      class="ph shrink-0 text-[13px] text-slate-400"
      :class="active.length ? 'ph-hourglass-medium' : 'ph-alarm'"
      aria-hidden="true"
    ></i>
    <template v-if="active.length">
      <span class="min-w-0 truncate">{{
        t("chat:message.job_wait.waiting", { names: namesOf(active) })
      }}</span>
      <span v-if="clock" class="shrink-0 tabular-nums">{{ " · " + clock }}</span>
    </template>
    <span v-else class="min-w-0 truncate">{{ t("chat:message.job_wait.resuming") }}</span>
  </div>
</template>
