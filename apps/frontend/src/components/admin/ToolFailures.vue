<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/ToolFailures.vue — Activity › Tool calls: the latest failures of a tool, each one leading to its run. -->
<script setup lang="ts">
import type { ToolFailure } from "@elpis/contracts";
import { computed } from "vue";

import { useAdminDomain } from "../../features/admin/domain";
import { glued, seconds } from "../../features/admin/figures";
import { toolCause } from "../../features/admin/measures";
import { t } from "../../platform/i18n";

/** `read`: the failures, or why they could not be read. */
const props = defineProps<{ read: readonly ToolFailure[] | string | undefined }>();
const adm = useAdminDomain();
const failures = computed(() => (typeof props.read === "object" ? props.read : []));
</script>

<template>
  <p v-if="typeof read === 'string'" class="mt-empty">{{ read }}</p>
  <div v-else class="mt-failures" :class="{ 'is-stale': adm.toolCalls.behind }">
    <button
      v-for="(failure, i) in failures"
      :key="i"
      type="button"
      class="mt-failures__row"
      :title="t('admin:tool_calls.open_run')"
      :disabled="!failure.run_id"
      @click="adm.openRun(failure.run_id)"
    >
      <span>{{ adm.toolCalls.moment(failure.ts) }}</span>
      <b>{{ failure.username || "–" }}</b>
      <span class="is-failure">{{ toolCause(failure.cause) }}</span>
      <span :title="failure.message">{{ failure.message }}</span>
      <span class="is-figure">{{ glued(seconds(failure.duration_ms / 1000)) }}</span>
      <code>{{ failure.run_id }}</code>
    </button>
  </div>
</template>
