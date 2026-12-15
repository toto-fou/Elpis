<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/chat/page/QuestionnaireChip.vue — chip "Resume the questionnaire · n of N" above the composer, while a closed questionnaire waits. -->
<script setup lang="ts">
import { COMPOSER_DOMAIN_KEY, useDomain } from "../../../features/chat/page/domains";
import { t } from "../../../platform/i18n";

const comp = useDomain(COMPOSER_DOMAIN_KEY);
</script>

<template>
  <div v-if="comp.askUserPanel && !comp.askUserPanel.open" class="flex mb-2">
    <button type="button" class="elpis-ask-reprendre" @click="comp.reopenAskUser">
      <i class="ph ph-list-checks" aria-hidden="true"></i>
      {{
        t("chat:page.questionnaire.resume", {
          done: comp.askUserAnswered,
          total: comp.askUserPanel.items.length,
        })
      }}
    </button>
  </div>
</template>
