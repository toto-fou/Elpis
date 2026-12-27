<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/WebPreview.vue — page shown by the web preview: a sandbox file, or a server of the sandbox on the preview's own origin, at full, tablet or phone width. -->
<script setup lang="ts">
import { computed, watch } from "vue";

import WebPreviewTools from "./WebPreviewTools.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const server = computed(() => ed.previewSource === "server");
const blocked = computed(
  () => server.value && (ed.previewServerState === "unreachable" || ed.previewServerState === "failed"),
);
watch(server, (shown) => shown && void ed.openPreviewServer(), { immediate: true });
// `allow-same-origin` only for the server: its origin is not that of Elpis, whereas a file is served by Elpis.
const SANDBOX = "allow-scripts allow-forms allow-modals";
const sandbox = computed(() =>
  server.value
    ? `${SANDBOX} allow-same-origin allow-downloads${ed.previewRestricted ? "" : " allow-popups"}`
    : `${SANDBOX} allow-popups`,
);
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
    <div
      v-else-if="blocked"
      role="alert"
      class="flex-1 flex flex-col items-center justify-center gap-3 px-6 text-center text-slate-600 bg-slate-50"
    >
      <i class="ph ph-plugs text-3xl" aria-hidden="true"></i>
      <p class="text-xs max-w-sm">
        {{
          ed.previewServerState === "failed"
            ? t("editor:web_preview.failed")
            : ed.previewClaimUrl.startsWith("https:")
              ? t("editor:web_preview.unreachable")
              : t("editor:web_preview.unreachable_http")
        }}
      </p>
      <div class="flex gap-2">
        <button
          v-if="ed.previewServerState === 'unreachable' && ed.previewClaimUrl.startsWith('https:')"
          class="px-3 py-1.5 rounded text-xs font-bold bg-blue-600 text-white hover:bg-blue-700"
          @click="ed.openPreviewInNewTab()"
        >
          {{ t("editor:area.open_in_browser_tab") }}
        </button>
        <button
          class="px-3 py-1.5 rounded text-xs font-bold border border-slate-300 hover:bg-slate-100"
          @click="ed.reloadPreview()"
        >
          {{ t("common:actions.retry") }}
        </button>
      </div>
    </div>
    <iframe
      v-else
      :key="ed.previewKey"
      :src="ed.previewSrc"
      :sandbox="sandbox"
      :title="t('editor:area.page_preview')"
      :style="{ width, background: '#fff', colorScheme: 'light' }"
      class="flex-1 min-h-0 max-w-full mx-auto border-none"
    ></iframe>
  </div>
</template>
