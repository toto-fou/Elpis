<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ContextAlert.vue — context nearly full banner: "Compact" first, "New chat" next. -->
<script setup lang="ts">
import { computed } from "vue";

import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
const compacterPossible = computed(() => !!comp.currentChatId && !comp.isStreaming);
</script>

<template>
  <div
    v-if="comp.conversationTooLong"
    role="status"
    class="mb-2 px-3 py-2 border rounded-xl text-xs flex flex-wrap items-center gap-2 shadow-sm bg-white border-slate-200"
    :title="t('chat:page.context_alert.title')"
    data-alerte-contexte
  >
    <i class="ph ph-warning text-amber-600 text-base shrink-0" aria-hidden="true"></i>
    <span class="flex-1 min-w-0 font-semibold text-slate-800">{{
      t("chat:page.context_alert.almost_full", { pct: comp.ctxRealPct })
    }}</span>
    <button
      type="button"
      class="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      :disabled="!compacterPossible"
      :title="
        compacterPossible
          ? t('chat:page.context_alert.compact_title')
          : t('chat:page.context_alert.compact_unavailable')
      "
      data-alerte-compacter
      @click="comp.manualCompress()"
    >
      <i class="ph ph-arrows-in-simple text-xs" aria-hidden="true"></i>
      {{ t("chat:page.context_alert.compact") }}
    </button>
    <button
      type="button"
      class="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100 transition-colors"
      @click="comp.startNewChat"
    >
      <i class="ph ph-plus text-xs" aria-hidden="true"></i> {{ t("chat:page.context_alert.new_chat") }}
    </button>
  </div>
</template>
