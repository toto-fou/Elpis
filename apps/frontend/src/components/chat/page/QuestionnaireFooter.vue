<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/QuestionnaireFooter.vue — composer footer during the questionnaire: "+" and mic of the normal bar, keyboard hint, Back and the primary (send) button; the model picker stays hidden. -->
<script setup lang="ts">
import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";
import SendButtons from "./SendButtons.vue";
import InputTools from "./InputTools.vue";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
</script>

<template>
  <div data-ask-bloc class="elpis-ask-pied">
    <InputTools />
    <span class="elpis-ask-aide elpis-ask-aide-clavier">{{ t("chat:page.questionnaire.keys_hint") }}</span>
    <span class="flex-1"></span>
    <button
      v-if="comp.askUserPanel && comp.askUserPanel.idx > 0"
      type="button"
      class="elpis-ask-btn elpis-ask-btn-g"
      @click="comp.askUserPrev"
    >
      {{ t("chat:page.questionnaire.back") }}
    </button>
    <SendButtons />
  </div>
</template>
