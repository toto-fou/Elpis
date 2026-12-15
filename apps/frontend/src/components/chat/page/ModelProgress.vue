<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ModelProgress.vue — model loading bar next to the picker. -->
<script setup lang="ts">
import { MODELS_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const mod = useDomain(MODELS_DOMAIN_KEY);
</script>

<template>
  <Transition name="model-load">
    <div
      v-if="mod.modelLoadingId && typeof mod.modelLoadPct === 'number'"
      role="progressbar"
      aria-valuemin="0"
      aria-valuemax="100"
      :aria-valuenow="Math.round(mod.modelLoadPct)"
      :aria-label="t('chat:page.model_progress.label', { model: mod.modelLoadingId })"
      :title="
        mod.modelLoadStage
          ? t('chat:page.model_progress.title_stage', {
              model: mod.modelLoadingId,
              stage: mod.modelLoadStage,
            })
          : t('chat:page.model_progress.title', { model: mod.modelLoadingId })
      "
      class="flex items-center gap-1.5 shrink-0"
    >
      <div class="w-16 h-1 rounded-full overflow-hidden bg-slate-200">
        <div
          class="h-full rounded-full bg-blue-500"
          :style="{ width: mod.modelLoadPct + '%', transition: 'width 200ms linear' }"
        ></div>
      </div>
      <span class="font-mono tabular-nums text-[10px] text-slate-500"
        >{{ Math.round(mod.modelLoadPct) }}%</span
      >
    </div>
  </Transition>
</template>
