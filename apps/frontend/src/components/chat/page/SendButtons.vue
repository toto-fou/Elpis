<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/SendButtons.vue — composer Stop or Send button; Next / Send answers during the questionnaire; sends the instruction written for an approval card. -->
<script setup lang="ts">
import { computed } from "vue";

import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
// Questionnaire open: this button becomes "Next" or "Send answers".
const questionnaire = computed(() => !!comp.askUserPanel?.open);
const last = computed(
  () => !!comp.askUserPanel && comp.askUserPanel.idx >= comp.askUserPanel.items.length - 1,
);
</script>

<template>
  <div class="shrink-0 flex items-center gap-2">
    <button
      v-if="questionnaire && comp.isStreaming"
      :title="t('chat:page.send.stop')"
      :aria-label="t('chat:page.send.stop')"
      class="h-8 w-8 flex items-center justify-center bg-red-50 text-red-600 rounded-lg hover:bg-red-600 hover:text-white transition-colors border border-red-200"
      @click="comp.stopGeneration"
    >
      <i class="ph ph-stop-circle text-lg"></i>
    </button>
    <button
      v-if="questionnaire"
      type="button"
      class="elpis-ask-btn elpis-ask-btn-p"
      :disabled="last && comp.isStreaming"
      @click="comp.askUserNext"
    >
      {{ last ? t("chat:page.send.send_answers") : t("chat:page.send.next") }}
      <i class="ph ph-arrow-elbow-down-left" aria-hidden="true"></i>
    </button>
    <button
      v-else-if="comp.hasInstruction"
      type="button"
      :title="t('chat:approval.instruction.send')"
      :aria-label="t('chat:approval.instruction.send')"
      class="h-8 w-8 flex items-center justify-center rounded-lg transition-colors bg-blue-600 text-white hover:bg-blue-700"
      data-send-instruction
      @click="comp.answerApproval('deny')"
    >
      <i class="ph ph-paper-plane-right text-sm"></i>
    </button>
    <button
      v-else-if="comp.isStreaming"
      :title="t('chat:page.send.stop')"
      :aria-label="t('chat:page.send.stop')"
      class="h-8 w-8 flex items-center justify-center rounded-lg transition-colors border"
      :class="
        comp.pendingApproval
          ? 'bg-slate-100 text-slate-700 border-transparent hover:bg-slate-200'
          : 'bg-red-50 text-red-600 border-red-200 hover:bg-red-600 hover:text-white'
      "
      @click="comp.stopGeneration"
    >
      <i class="ph ph-stop-circle text-lg"></i>
    </button>
    <button
      v-else
      :disabled="
        comp.noEngineAllowed ||
        comp.isStoring ||
        (!comp.inputMessage.trim() && comp.attachedFiles.length === 0)
      "
      :title="comp.noEngineAllowed ? t('chat:page.send.no_server') : t('chat:page.send.send_message')"
      :aria-label="t('chat:page.send.send_message')"
      class="h-8 w-8 flex items-center justify-center rounded-lg transition-colors bg-blue-600 text-white hover:bg-blue-700 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
      data-send
      @keydown.enter="$event.repeat && $event.preventDefault()"
      @click="$event.detail > 1 || comp.sendMessage()"
    >
      <i
        class="ph text-sm"
        :class="comp.isStoring ? 'ph-spinner-gap animate-spin' : 'ph-paper-plane-right'"
      ></i>
    </button>
  </div>
</template>
