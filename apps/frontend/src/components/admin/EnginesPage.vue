<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/EnginesPage.vue — Models › Engines: the main LLM engine, those shared with the accounts, and the way to add one. -->
<script setup lang="ts">
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import EngineRow from "./EngineRow.vue";
import ServicePage from "./ServicePage.vue";

const adm = useAdminDomain();
</script>

<template>
  <ServicePage>
    <template #first>
      <div class="sv-list">
        <EngineRow v-for="id in adm.engineIds" :id="id" :key="id" />
      </div>
      <div class="sv-foot">
        <button type="button" class="adm-btn adm-tool" @click="adm.addEngine()">
          <i class="ph ph-plus" aria-hidden="true"></i>{{ t("admin:engines.add") }}
        </button>
      </div>
    </template>
  </ServicePage>
</template>
