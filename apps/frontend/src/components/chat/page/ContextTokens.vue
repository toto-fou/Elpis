<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/ContextTokens.vue — context in tokens in the composer row (Elpis first display): "used / window" at rest; during the turn, duration, rate and "measured + generated / window". -->
<script setup lang="ts">
import { MODELS_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { formatNumber } from "../../../platform/format";
import { t } from "../../../platform/i18n";

const mod = useDomain(MODELS_DOMAIN_KEY);
</script>

<template>
  <div
    v-if="mod.liveGen"
    class="shrink min-w-0 overflow-hidden flex items-center gap-2 px-1.5 text-[11px] font-mono text-slate-500 tabular-nums select-none whitespace-nowrap"
    data-contexte-jetons="direct"
  >
    <span
      class="inline-block w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse shrink-0"
      aria-hidden="true"
    ></span>
    <span>{{ mod.liveGen.secLabel }}</span>
    <template v-if="mod.liveGen.tokPerSec !== null">
      <span class="text-slate-300" aria-hidden="true">·</span>
      <span :title="t('chat:page.context_tokens.speed')">{{
        t("chat:page.context_tokens.rate", { rate: mod.liveGen.tokPerSec })
      }}</span>
    </template>
    <template v-if="mod.liveGen.ctxLabel">
      <span class="text-slate-300" aria-hidden="true">·</span>
      <span
        class="flex items-center gap-1"
        :class="mod.kvTextClass(mod.liveGen.pct)"
        :title="t('chat:page.context_tokens.live_title', { ctx: mod.liveGen.ctxLabel, pct: mod.liveGen.pct })"
      >
        <i class="ph ph-database text-[10px]" aria-hidden="true"></i>{{ mod.liveGen.ctxLabel }}
      </span>
    </template>
  </div>
  <div
    v-else-if="mod.ctxUsage && mod.ctxUsage.total"
    class="shrink min-w-0 overflow-hidden flex items-center gap-1 px-1.5 text-[11px] font-mono tabular-nums select-none whitespace-nowrap"
    :class="mod.kvTextClass(mod.ctxUsage.pct)"
    :title="
      t(
        mod.ctxUsage.persisted
          ? 'chat:page.context_tokens.used_title_saved'
          : 'chat:page.context_tokens.used_title',
        {
          used: formatNumber(mod.ctxUsage.used),
          total: formatNumber(mod.ctxUsage.total),
          pct: mod.ctxUsage.pct,
        },
      )
    "
    data-contexte-jetons="repos"
  >
    <i class="ph ph-database text-[10px]" aria-hidden="true"></i>{{ mod.fmtCtxUsage(mod.ctxUsage) }}
  </div>
</template>
