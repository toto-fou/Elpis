<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/CompactionInfo.vue — compressions already done in the conversation (rounds, cap). -->
<script setup lang="ts">
import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
</script>

<template>
  <transition name="fade">
    <div
      v-if="
        !comp.liveGen &&
        comp.compressionState &&
        (comp.compressionState.round > 0 || comp.compressionState.reason === 'max_reached')
      "
      class="mb-2 flex items-center justify-center gap-2 text-[11px] text-slate-400 tabular-nums select-none"
    >
      <span
        v-if="comp.compressionState.round > 0"
        class="flex items-center gap-1 font-mono text-slate-400"
        :title="
          comp.compressionState.max > 0
            ? t('chat:page.compaction_info.rounds_max', {
                count: comp.compressionState.round,
                max: comp.compressionState.max,
              })
            : t('chat:page.compaction_info.rounds', { count: comp.compressionState.round })
        "
      >
        <i class="ph ph-arrows-in-simple" style="font-size: 10px"></i>{{ comp.compressionState.round
        }}{{ comp.compressionState.max > 0 ? "/" + comp.compressionState.max : "" }}
      </span>
      <span
        v-if="comp.compressionState.reason === 'max_reached'"
        class="flex items-center gap-1 text-amber-600/90"
        :title="t('chat:page.compaction_info.limit_title')"
      >
        <i class="ph ph-prohibit" style="font-size: 11px"></i> {{ t("chat:page.compaction_info.limit") }}
      </span>
    </div>
  </transition>
</template>
