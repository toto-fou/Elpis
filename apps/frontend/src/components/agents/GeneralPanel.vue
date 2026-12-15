<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/GeneralPanel.vue — General tab of the detail view: name (fixed for a built-in agent), description read by the assistant, tool-call budget. -->
<script setup lang="ts">
import { useId } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";

const rg = useSettingsDomain();
const uid = useId();
</script>

<template>
  <div v-if="rg.agentForm" class="flex flex-col gap-4">
    <div class="flex flex-col gap-1.5">
      <label
        class="text-[13px] font-semibold text-slate-800"
        :for="uid + '-nom'"
        :title="
          rg.agentForm._template
            ? t('agents:general.name_hint_shipped')
            : t('agents:general.name_hint_personal')
        "
        >{{ t("agents:general.name") }}</label
      >
      <input
        :id="uid + '-nom'"
        v-model="rg.agentForm.name"
        :readonly="rg.agentForm._template"
        :aria-readonly="rg.agentForm._template ? 'true' : undefined"
        :placeholder="t('agents:general.name_placeholder')"
        class="set-input font-mono max-w-xs"
        data-agent-nom
      />
    </div>
    <div class="flex flex-col gap-1.5">
      <label
        class="text-[13px] font-semibold text-slate-800"
        :for="uid + '-desc'"
        :title="t('agents:general.description_hint')"
        >{{ t("agents:general.description") }}</label
      >
      <input
        :id="uid + '-desc'"
        v-model="rg.agentForm.description"
        maxlength="200"
        :placeholder="
          rg.agentForm._template
            ? rg.agentForm._tplSummary || t('agents:general.description_placeholder_shipped')
            : t('agents:general.description_placeholder')
        "
        class="set-input"
        data-agent-description
      />
    </div>
    <div class="flex items-center gap-2.5">
      <label
        class="text-[13px] font-semibold text-slate-800"
        :for="uid + '-budget'"
        :title="t('agents:general.budget_hint')"
        >{{ t("agents:general.budget") }}</label
      >
      <input
        :id="uid + '-budget'"
        v-model="rg.agentForm.max_iters"
        type="number"
        min="1"
        :max="rg.CUSTOM_ITERS_MAX"
        :placeholder="
          rg.agentForm._template && rg.agentForm._tplIters
            ? String(rg.agentForm._tplIters)
            : t('agents:general.budget_default')
        "
        class="set-input font-mono w-24 text-right"
        data-agent-budget
      />
      <span class="text-[13px] text-slate-600">{{ t("agents:general.budget_unit") }}</span>
    </div>
  </div>
</template>
