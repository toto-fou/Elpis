<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/DropOverlay.vue — file drop veil over the chat column. -->
<script setup lang="ts">
import { CHAT_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const conv = useDomain(CHAT_DOMAIN_KEY);
</script>

<template>
  <div
    v-if="conv.chatDragOver"
    class="elpis-dragover absolute inset-0 z-[100] pointer-events-none flex items-center justify-center"
    style="background: color-mix(in srgb, var(--accent) 8%, transparent); backdrop-filter: blur(2px)"
  >
    <div
      class="bg-white rounded-2xl shadow-2xl border-2 border-dashed border-blue-500 px-8 py-6 flex flex-col items-center gap-3 max-w-md"
    >
      <div class="w-14 h-14 rounded-full bg-blue-50 flex items-center justify-center">
        <i class="ph ph-upload-simple text-3xl text-blue-600"></i>
      </div>
      <div class="text-center">
        <div class="font-semibold text-slate-800 text-base">{{ t("chat:page.drop_overlay.title") }}</div>
        <div class="text-xs text-slate-500 mt-1">{{ t("chat:page.drop_overlay.hint") }}</div>
      </div>
    </div>
  </div>
</template>
