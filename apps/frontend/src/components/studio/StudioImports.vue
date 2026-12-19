<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioImports.vue — imports in progress under the Studio header: the file being sent, the ones waiting, each failure with its reason. -->
<script setup lang="ts">
import { computed } from "vue";

import { useStudioDomain } from "../../features/studio/domain";
import { t } from "../../platform/i18n";

const d = useStudioDomain();
const sending = computed(() => d.studioImports.find((e) => e.state === "sending") ?? null);
const waiting = computed(() => d.studioImports.filter((e) => e.state === "waiting").length);
const failed = computed(() => d.studioImports.filter((e) => e.state === "failed"));
</script>

<template>
  <Transition name="fade">
    <div
      v-if="d.studioImports.length"
      class="shrink-0 flex items-start gap-3 px-4 py-2 border-b border-slate-200 bg-slate-50 text-[12.5px]"
      aria-live="polite"
      data-studio-imports
    >
      <div class="flex-1 min-w-0 flex flex-col gap-0.5">
        <p v-if="sending" class="flex items-center gap-2 text-slate-700" data-studio-import-sending>
          <i class="ph ph-circle-notch animate-spin" aria-hidden="true"></i>
          <span class="truncate">{{ t("studio:page.importing", { name: sending.name }) }}</span>
          <span v-if="waiting" class="text-slate-500 shrink-0">{{
            t("studio:page.import_waiting", { count: waiting })
          }}</span>
        </p>
        <p v-for="e in failed" :key="e.key" class="text-red-600 break-words" data-studio-import-error>
          {{ t("studio:page.import_failed", { name: e.name, reason: e.error }) }}
        </p>
      </div>
      <button
        v-if="failed.length && !d.studioImporting"
        type="button"
        class="shrink-0 h-7 px-2.5 rounded-md text-slate-600 hover:bg-slate-100 transition-colors"
        data-studio-import-dismiss
        @click="d.dismissStudioImports()"
      >
        {{ t("common:actions.close") }}
      </button>
    </div>
  </Transition>
</template>
