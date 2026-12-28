<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/WebPreview.vue — page shown by the web preview: a sandbox file, or a server of the sandbox in the page Elpis puts around it, at full, tablet or phone width. -->
<script setup lang="ts">
import { computed, watch } from "vue";

import WebPreviewTools from "./WebPreviewTools.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const server = computed(() => ed.previewSource === "server");
watch(server, (shown) => shown && void ed.openPreviewServer(), { immediate: true });
const width = computed(() => ({ full: "100%", tablet: "820px", phone: "390px" })[ed.previewWidth]);
</script>

<template>
  <div class="absolute inset-0 bg-slate-100 flex flex-col">
    <WebPreviewTools />
    <div
      v-if="!server && !ed.previewPath"
      class="flex-1 flex flex-col items-center justify-center text-slate-500 bg-slate-50"
    >
      <i class="ph ph-browser text-3xl mb-2" aria-hidden="true"></i>
      <p class="text-xs">{{ t("editor:area.give_html_file") }}</p>
    </div>
    <!-- Two frames: a file must never be loaded in the one of the server, which is a page of Elpis. -->
    <iframe
      v-else-if="server"
      :key="`server-${ed.previewKey}`"
      :src="ed.previewSrc"
      :title="t('editor:area.page_preview')"
      :style="{ width }"
      class="flex-1 min-h-0 max-w-full mx-auto border-none"
      @load="ed.previewServerShown($event)"
      @page="ed.previewServerPageShown($event.detail)"
    ></iframe>
    <iframe
      v-else
      :key="`file-${ed.previewKey}`"
      :src="ed.previewSrc"
      sandbox="allow-scripts allow-forms allow-modals allow-popups"
      :title="t('editor:area.page_preview')"
      :style="{ width, background: '#fff', colorScheme: 'light' }"
      class="flex-1 min-h-0 max-w-full mx-auto border-none"
    ></iframe>
  </div>
</template>
