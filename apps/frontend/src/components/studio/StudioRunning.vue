<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioRunning.vue — creation on its way, in the panel where its image will open: how far it is, the time taken, stop, its description and its size. -->
<script setup lang="ts">
import type { RunningCreation } from "../../features/studio/creation";
import { useStudioDomain } from "../../features/studio/domain";
import { jobLabel } from "../../features/studio/job";
import { clock } from "../../features/studio/video";
import { t } from "../../platform/i18n";

const props = defineProps<{ creation: RunningCreation }>();
const d = useStudioDomain();
</script>

<template>
  <div class="h-11 shrink-0 flex items-center px-3.5 border-b border-slate-200">
    <span class="text-[12.5px] text-slate-500">{{
      props.creation.kind === "video" ? t("studio:video.kind_video") : t("studio:video.kind_image")
    }}</span>
  </div>
  <div
    class="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-3.5 flex flex-col gap-3.5"
    :data-studio-creating="props.creation.kind"
  >
    <div
      class="shrink-0 w-full max-h-[360px] rounded-xl bg-slate-100 flex flex-col items-center justify-center gap-2 px-3 text-center text-[13px] text-slate-600"
      :style="{
        aspectRatio: props.creation.size ? `${props.creation.size.w} / ${props.creation.size.h}` : '1 / 1',
      }"
    >
      <i
        class="ph ph-circle-notch text-[26px] animate-spin motion-reduce:animate-none"
        aria-hidden="true"
      ></i>
      <span role="status">{{ jobLabel(props.creation.phase) }}</span>
      <span class="tabular-nums" data-studio-creating-time>{{ clock(props.creation.elapsed) }}</span>
      <span
        v-if="props.creation.phase.phase === 'running' && props.creation.phase.percent !== null"
        class="w-32 h-1 rounded-full bg-slate-200 overflow-hidden"
        aria-hidden="true"
        ><span
          class="block h-full bg-blue-600 transition-[width] motion-reduce:transition-none"
          :style="{ width: `${props.creation.phase.percent}%` }"
        ></span
      ></span>
    </div>
    <div>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 h-[30px] px-3 rounded-lg text-[13px] font-medium bg-slate-100 text-slate-800 hover:bg-slate-200 transition-colors"
        data-studio-creating-stop
        @click="d.studioCreation.stop(props.creation.kind)"
      >
        <i class="ph ph-stop text-[15px]" aria-hidden="true"></i>{{ t("studio:create.stop") }}
      </button>
    </div>
    <p class="text-sm leading-relaxed text-slate-800 break-words" data-studio-creating-prompt>
      {{ props.creation.prompt }}
    </p>
    <dl v-if="props.creation.size" class="grid grid-cols-[110px_1fr] gap-x-2.5 gap-y-1.5 text-[13px]">
      <dt class="text-slate-500">{{ t("studio:panel.size") }}</dt>
      <dd class="text-slate-800 tabular-nums">{{ props.creation.size.w }} × {{ props.creation.size.h }}</dd>
      <template v-if="props.creation.count > 1">
        <dt class="text-slate-500">{{ t("studio:create.count") }}</dt>
        <dd class="text-slate-800 tabular-nums">{{ props.creation.count }}</dd>
      </template>
    </dl>
  </div>
</template>
