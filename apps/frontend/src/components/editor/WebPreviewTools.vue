<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/WebPreviewTools.vue — row above the previewed page: running servers, network notice, page width and opening in a tab. -->
<script setup lang="ts">
import { computed } from "vue";

import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const ICONS = { full: "ph-desktop", tablet: "ph-device-tablet", phone: "ph-device-mobile" } as const;
const widthLabel = computed(
  () =>
    ({
      full: t("editor:web_preview.width_full"),
      tablet: t("editor:web_preview.width_tablet"),
      phone: t("editor:web_preview.width_phone"),
    })[ed.previewWidth],
);
const running = computed(() => ed.previewServers.some((s) => s.port === ed.previewPort));
</script>

<template>
  <div
    class="h-7 shrink-0 flex items-center gap-2 px-2 bg-[#252526] border-b border-black/20 text-[11px] text-slate-400"
  >
    <select
      v-if="ed.previewSource === 'server' && ed.previewServers.length > 0"
      :aria-label="t('editor:web_preview.servers')"
      :title="t('editor:web_preview.servers')"
      :value="running ? ed.previewPort : ''"
      class="min-w-0 max-w-[14rem] bg-[#1e1e1e] text-slate-300 rounded border border-white/10 px-1 py-0.5"
      @change="ed.choosePreviewServer(Number(($event.target as HTMLSelectElement).value))"
    >
      <option v-if="!running" value="" disabled>{{ t("editor:web_preview.servers") }}</option>
      <option v-for="s in ed.previewServers" :key="s.port" :value="s.port">
        {{ s.name ? `${s.port} — ${s.name}` : s.port }}
      </option>
    </select>
    <span
      v-if="ed.previewSource === 'server' && ed.previewRestricted"
      class="min-w-0 truncate"
      :title="t('editor:web_preview.restricted_title')"
    >
      <i class="ph ph-shield-check" aria-hidden="true"></i> {{ t("editor:web_preview.restricted") }}
    </span>
    <span class="flex-1"></span>
    <button
      :title="widthLabel"
      :aria-label="widthLabel"
      class="shrink-0 w-6 h-5 flex items-center justify-center rounded hover:bg-white/5 hover:text-white"
      @click="ed.cyclePreviewWidth()"
    >
      <i class="ph" :class="ICONS[ed.previewWidth]" aria-hidden="true"></i>
    </button>
    <button
      v-if="ed.previewSource === 'file' || !ed.previewRestricted"
      :title="t('editor:area.open_in_browser_tab')"
      :aria-label="t('editor:area.open_in_browser_tab')"
      class="shrink-0 w-6 h-5 flex items-center justify-center rounded hover:bg-white/5 hover:text-white"
      @click="ed.openPreviewInNewTab()"
    >
      <i class="ph ph-arrow-square-out" aria-hidden="true"></i>
    </button>
  </div>
</template>
