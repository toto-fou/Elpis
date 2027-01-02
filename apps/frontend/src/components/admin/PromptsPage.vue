<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/PromptsPage.vue — Assistant › Prompts: the texts sent to the model, those worth changing first. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import PromptRow from "./PromptRow.vue";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
</script>

<template>
  <ServicePage :heading="t('admin:prompts.texts')">
    <template #first>
      <div class="sv-list">
        <PromptRow v-for="row in adm.usualPrompts" :key="row.category" v-bind="row" />
      </div>
      <details v-if="adm.otherPrompts.length" class="sv-more">
        <summary>
          <i class="ph ph-caret-right" aria-hidden="true"></i>{{ t("admin:prompts.others")
          }}<span>{{ adm.otherPrompts.length }}</span>
        </summary>
        <div class="sv-list">
          <PromptRow v-for="row in adm.otherPrompts" :key="row.category" v-bind="row" />
        </div>
      </details>
    </template>
  </ServicePage>
</template>
