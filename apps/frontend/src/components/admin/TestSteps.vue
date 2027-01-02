<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/TestSteps.vue — steps of a provider's test: what passed, what to look at and what failed, under the server they speak to when there are several. -->
<script setup lang="ts">
import type { ReponseEssaiFournisseur } from "@elpis/contracts";
import { computed } from "vue";

import { SIGNS } from "../../features/admin/status";
import { t } from "../../platform/i18n";

const props = defineProps<{ steps: readonly ReponseEssaiFournisseur["steps"][number][] }>();
const LEVELS = {
  ok: { sign: "ok", said: "admin:test_steps.ok" },
  warn: { sign: "warn", said: "admin:test_steps.warn" },
  fail: { sign: "down", said: "admin:test_steps.fail" },
} as const;
const servers = computed(() => Map.groupBy(props.steps, (step) => step.target ?? ""));
</script>

<template>
  <template v-for="[server, met] in servers" :key="server">
    <p v-if="server && servers.size > 1" class="sv-found">
      <code>{{ server }}</code>
    </p>
    <p
      v-for="step in met"
      :key="step.id"
      class="sv-found"
      :data-state="LEVELS[step.level].sign"
      :title="step.target ?? undefined"
    >
      <i class="ph" :class="SIGNS[LEVELS[step.level].sign]" aria-hidden="true"></i>
      <span class="sr-only">{{ t(LEVELS[step.level].said) }}</span>
      <span
        ><b>{{ step.label }}</b> {{ step.detail }}</span
      >
    </p>
  </template>
</template>
