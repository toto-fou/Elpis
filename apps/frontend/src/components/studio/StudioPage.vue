<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/studio/StudioPage.vue — Studio page ("More" menu): header (back, count, filter, import, create), imports in progress, gallery and open-image panel, or the editing space. -->
<script setup lang="ts">
import { computed, useTemplateRef } from "vue";

import { useStudioDomain } from "../../features/studio/domain";
import { provideImageEditorHost } from "../../features/studio/editor/domain";
import { t } from "../../platform/i18n";
import StudioEditor from "./editor/StudioEditor.vue";
import StudioGallery from "./StudioGallery.vue";
import StudioImports from "./StudioImports.vue";
import StudioPanel from "./StudioPanel.vue";

const d = useStudioDomain();
provideImageEditorHost(d.studioEditorHost);
const picker = useTemplateRef<HTMLInputElement>("picker");

const chatFilterTitle = computed(() =>
  d.currentChatId
    ? t("studio:page.filter_chat_title", { title: d.currentChatTitle || t("studio:page.untitled_chat") })
    : t("studio:page.filter_chat_none"),
);

/** Files chosen in the picker go to the import queue; the field is emptied so the same file can be chosen again. */
function onPicked(e: Event): void {
  const input = e.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (files.length) void d.importStudioFiles(files);
}

const BUTTON =
  "inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-[13px] font-medium whitespace-nowrap transition-colors";
const SEGMENT = "h-[26px] px-3 rounded-[7px] text-[12.5px] transition-colors";
</script>

<template>
  <div
    v-if="d.currentView === 'studio'"
    role="region"
    :aria-label="t('studio:page.region')"
    class="elpis-studio-page absolute inset-0 z-[45] bg-white flex flex-col"
    data-studio
  >
    <StudioEditor
      v-if="d.studioEditing && d.studioEngine"
      :image="d.studioEditing.image"
      :status="d.studioEngine"
      :initial-tool="d.studioEditing.tool"
      @close="d.closeStudioEditor()"
      @saved="d.studioEditorSaved($event)"
    />
    <template v-else>
      <header class="h-14 shrink-0 flex items-center gap-3 px-4 border-b border-slate-200">
        <button
          type="button"
          :title="t('studio:page.back_to_chat')"
          :aria-label="t('studio:page.back_to_chat')"
          class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0"
          data-studio-back
          @click="d.closeStudio()"
        >
          <i class="ph ph-arrow-left text-lg" aria-hidden="true"></i>
        </button>
        <h2 class="font-bold text-base text-slate-900 tracking-tight">{{ t("studio:page.title") }}</h2>
        <span
          v-if="d.studioKeep"
          class="text-[12.5px] text-slate-500 tabular-nums whitespace-nowrap"
          :title="t('studio:page.count_title', { keep: d.studioKeep })"
          data-studio-count
          ><b class="font-semibold text-slate-700">{{ d.studioTotal }}</b> / {{ d.studioKeep }}</span
        >
        <div
          class="inline-flex p-0.5 rounded-[9px] bg-slate-100 shrink-0"
          role="group"
          :aria-label="t('studio:page.filter')"
          data-studio-filter
        >
          <button
            type="button"
            :class="[
              SEGMENT,
              d.studioFilter === 'all' ? 'bg-white text-slate-900 font-semibold shadow-sm' : 'text-slate-600',
            ]"
            :aria-pressed="d.studioFilter === 'all' ? 'true' : 'false'"
            @click="d.setStudioFilter('all')"
          >
            {{ t("studio:page.filter_all") }}
          </button>
          <button
            type="button"
            :class="[
              SEGMENT,
              d.studioFilter === 'chat'
                ? 'bg-white text-slate-900 font-semibold shadow-sm'
                : 'text-slate-600',
            ]"
            :aria-pressed="d.studioFilter === 'chat' ? 'true' : 'false'"
            :disabled="!d.currentChatId"
            :title="chatFilterTitle"
            @click="d.setStudioFilter('chat')"
          >
            {{ t("studio:page.filter_chat") }}
          </button>
        </div>
        <div class="ml-auto flex items-center gap-2 shrink-0">
          <button
            type="button"
            :class="[BUTTON, 'bg-slate-100 text-slate-800 hover:bg-slate-200']"
            :title="t('studio:page.import_title')"
            data-studio-import
            @click="picker?.click()"
          >
            <i class="ph ph-upload-simple text-[15px]" aria-hidden="true"></i>{{ t("studio:page.import") }}
          </button>
          <input
            ref="picker"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            class="hidden"
            data-studio-picker
            @change="onPicked"
          />
          <button
            type="button"
            :class="[BUTTON, 'bg-blue-600 text-white hover:bg-blue-700']"
            :title="t('studio:page.create_title')"
            data-studio-create
            @click="d.createStudioImage()"
          >
            <i class="ph ph-sparkle text-[15px]" aria-hidden="true"></i>{{ t("studio:page.create") }}
          </button>
        </div>
      </header>
      <StudioImports />
      <div class="flex-1 min-h-0 flex">
        <StudioGallery />
        <StudioPanel />
      </div>
    </template>
  </div>
</template>
