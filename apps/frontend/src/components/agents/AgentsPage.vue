<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/AgentsPage.vue — full-screen Agents page (More menu): header (back, creation assistant, global switch, actions of the open agent), grid or detail view. -->
<script setup lang="ts">
import { computed } from "vue";

import { formRow } from "../../features/agents/page";
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import AssistantButton from "../common/AssistantButton.vue";
import AgentDetail from "./AgentDetail.vue";
import AgentGrid from "./AgentGrid.vue";

const rg = useSettingsDomain();
const globalEnabled = computed(() => !!rg.features.agents && !!rg.settings.agents_enabled);
/** Global switch: the box follows the effective state, a click saves the account's choice. */
function toggleGlobal(ev: Event): void {
  rg.settings.agents_enabled = (ev.target as HTMLInputElement).checked;
  void rg.persistAgentsEnabled();
}
const detail = computed(() => rg.agentForm !== null);
const row = computed(() => formRow(rg.agentBank, rg.agentForm));
const detailKey = computed(() => {
  const f = rg.agentForm;
  return !f ? "" : f._template ? "t:" + f.name : "c:" + f._idx;
});
const BUTTON =
  "inline-flex items-center gap-1.5 px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-slate-700 hover:bg-slate-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const DANGER =
  "inline-flex items-center gap-1.5 px-3 min-h-8 rounded-lg border border-slate-200 bg-white text-[13px] text-red-700 hover:bg-red-50 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
const PRIMARY =
  "inline-flex items-center gap-1.5 px-3.5 min-h-8 rounded-lg bg-blue-600 text-white text-[13px] font-semibold hover:bg-blue-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500";
</script>

<template>
  <div
    v-if="rg.currentView === 'agents'"
    role="region"
    :aria-label="t('agents:page.region')"
    class="elpis-agents-page absolute inset-0 z-[45] bg-white flex flex-col"
  >
    <header
      class="min-h-16 shrink-0 flex flex-wrap items-center gap-3 px-4 py-2 bg-white border-b border-slate-200"
    >
      <button
        type="button"
        :title="detail ? t('agents:page.back_to_agents') : t('agents:page.back_to_chat')"
        :aria-label="detail ? t('agents:page.back_to_agents') : t('agents:page.back_to_chat')"
        class="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-50 hover:text-slate-700 flex items-center justify-center transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        data-agents-retour
        @click="detail ? rg.leaveAgentForm() : rg.closeAgentsPage()"
      >
        <i class="ph ph-arrow-left text-lg" aria-hidden="true"></i>
      </button>
      <i class="ph ph-robot text-blue-500 text-2xl shrink-0" aria-hidden="true"></i>
      <div class="flex-1 min-w-40">
        <template v-if="!detail || !rg.agentForm">
          <h2 class="font-bold text-base text-slate-900 tracking-tight leading-tight">
            {{ t("agents:page.title") }}
          </h2>
          <p class="text-xs text-slate-500 truncate">{{ t("agents:page.subtitle") }}</p>
        </template>
        <template v-else>
          <p class="text-xs text-slate-500" data-agents-chemin>
            {{
              t("agents:page.breadcrumb", {
                group: t(rg.agentForm._template ? "agents:group.shipped" : "agents:group.personal"),
              })
            }}
          </p>
          <h2 class="font-bold text-base font-mono text-slate-900 tracking-tight leading-tight">
            {{ rg.agentForm.name.trim() || t("agents:new_agent") }}
          </h2>
        </template>
      </div>

      <template v-if="!detail">
        <AssistantButton
          :button-class="BUTTON"
          :title="t('agents:page.assistant_title')"
          data-agents-assistant
          @click="rg.openAssistant('agent')"
        />
        <label
          class="inline-flex items-center gap-2 h-8 text-[13px] text-slate-700 cursor-pointer"
          :title="t('agents:page.global_hint')"
        >
          <span>{{ t("agents:page.subagents") }}</span>
          <input
            :checked="globalEnabled"
            type="checkbox"
            role="switch"
            :disabled="!rg.features.agents"
            :aria-checked="globalEnabled ? 'true' : 'false'"
            class="sr-only peer"
            data-agents-global
            @change="toggleGlobal"
          />
          <span class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"></span>
          <span class="text-slate-600" data-agents-global-etat>{{
            !rg.features.agents
              ? t("agents:page.global_state.disabled_by_admin")
              : rg.settings.agents_enabled
                ? t("agents:page.global_state.on")
                : t("agents:page.global_state.off")
          }}</span>
        </label>
      </template>
      <template v-else>
        <button
          v-if="row"
          type="button"
          :class="BUTTON"
          :title="t('agents:page.duplicate_hint')"
          data-agent-dup
          @click="rg.duplicateAgent(row)"
        >
          <i class="ph ph-copy" aria-hidden="true"></i> {{ t("agents:page.duplicate") }}
        </button>
        <button
          v-if="row && row.template && row.modified"
          type="button"
          :class="BUTTON"
          :title="t('agents:page.reset_hint')"
          data-agent-reset
          @click="rg.resetAgentToTemplate(row)"
        >
          <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i> {{ t("agents:page.reset") }}
        </button>
        <button
          v-if="row && !row.template"
          type="button"
          :class="DANGER"
          data-agent-delete
          @click="rg.deleteCustomAgent(row)"
        >
          <i class="ph ph-trash" aria-hidden="true"></i> {{ t("common:actions.delete") }}
        </button>
        <button
          type="button"
          :class="PRIMARY"
          :title="t('agents:page.save_hint')"
          data-agent-save
          @click="rg.saveAgentForm()"
        >
          {{ t("common:actions.save") }}
        </button>
      </template>
    </header>

    <AgentDetail v-if="detail" :key="detailKey" />
    <AgentGrid v-else />
  </div>
</template>
