<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/InstructionsPanel.vue — Instructions tab of the detail view: text read by the agent (English), Template and Restore buttons. -->
<script setup lang="ts">
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";

const rg = useSettingsDomain();
const BUTTON =
  "inline-flex items-center gap-1.5 px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
</script>

<template>
  <div v-if="rg.agentForm" class="flex flex-col gap-2">
    <div class="flex items-center gap-2">
      <span
        class="flex-1 text-[13px] font-semibold text-slate-800"
        :title="
          rg.agentForm._template
            ? t('agents:instructions.hint_shipped')
            : t('agents:instructions.hint_personal')
        "
        >{{ t("agents:instructions.text") }}
        <span class="font-normal text-slate-500" data-agent-nb-car>{{
          t("agents:instructions.chars", { count: (rg.agentForm.prompt ?? "").length })
        }}</span></span
      >
      <button
        v-if="rg.agentFormPromptDiffers"
        type="button"
        :class="BUTTON"
        :title="t('agents:instructions.restore_hint')"
        data-agent-prompt-restore
        @click="rg.restoreTemplatePrompt()"
      >
        <i class="ph ph-arrow-counter-clockwise text-[13px]" aria-hidden="true"></i>
        {{ t("agents:instructions.restore") }}
      </button>
      <button
        v-else-if="!(rg.agentForm.prompt || '').trim()"
        type="button"
        :class="BUTTON"
        :title="t('agents:instructions.template_hint')"
        data-agent-gabarit
        @click="rg.insertAgentTemplate()"
      >
        <i class="ph ph-file-text text-[13px]" aria-hidden="true"></i> {{ t("agents:instructions.template") }}
      </button>
    </div>
    <textarea
      v-model="rg.agentForm.prompt"
      rows="14"
      :aria-label="t('agents:instructions.label')"
      :placeholder="t('agents:instructions.placeholder')"
      class="set-textarea font-mono w-full"
      data-agent-prompt
    ></textarea>
  </div>
</template>
