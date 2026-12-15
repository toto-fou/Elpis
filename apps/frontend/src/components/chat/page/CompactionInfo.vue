<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/CompactionInfo.vue — compaction limit reached for the chat: older messages will leave the model's context. -->
<script setup lang="ts">
import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
</script>

<template>
  <transition name="fade">
    <div
      v-if="!comp.liveGen && comp.compressionState && comp.compressionState.reason === 'max_reached'"
      class="mb-2 flex items-center justify-center gap-1 text-[11px] text-amber-600/90 select-none"
      :title="t('chat:page.compaction_info.limit_title')"
    >
      <i class="ph ph-prohibit" style="font-size: 11px" aria-hidden="true"></i>
      {{ t("chat:page.compaction_info.limit") }}
    </div>
  </transition>
</template>
