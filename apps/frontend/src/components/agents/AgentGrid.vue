<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/AgentGrid.vue — grid view of the Agents page: warnings, built-in and personal groups, "New agent" card (and the assistant card while no personal agent exists). -->
<script setup lang="ts">
import { computed } from "vue";

import { agentGroups } from "../../features/agents/page";
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import AssistantButton from "../common/AssistantButton.vue";
import AgentCard from "./AgentCard.vue";

const rg = useSettingsDomain();
const groups = computed(() => agentGroups(rg.agentBank, rg.agentCustomCount, rg.CUSTOM_AGENTS_MAX));
const noneActive = computed(
  () => !!rg.settings.agents_enabled && rg.agentBank.length > 0 && !rg.agentBank.some((a) => a.enabled),
);
</script>

<template>
  <div class="flex-1 min-h-0 overflow-y-auto px-6 py-5">
    <div class="max-w-[1180px] mx-auto flex flex-col gap-3.5">
      <p
        v-if="!rg.features.agents"
        class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
        data-agents-desactives
      >
        {{ t("agents:grid.disabled_by_admin") }}
      </p>
      <p
        v-if="noneActive"
        class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2"
        data-agents-none-active
      >
        {{ t("agents:grid.none_active") }}
      </p>
      <section v-for="g in groups" :key="g.id" :aria-labelledby="'agents-' + g.id" :data-agent-groupe="g.id">
        <h3
          :id="'agents-' + g.id"
          class="mb-2 text-[13px] font-semibold text-slate-600"
          :title="g.id === 'perso' ? t('agents:group.personal_hint') : undefined"
        >
          {{ g.title }}
        </h3>
        <ul class="grid gap-3.5 grid-cols-[repeat(auto-fill,minmax(270px,1fr))]">
          <AgentCard v-for="a in g.agents" :key="a.name" :agent="a" />
          <li v-if="g.id === 'perso'" class="flex">
            <button
              type="button"
              class="flex-1 min-h-[7.5rem] flex items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-slate-300 text-[13.5px] text-slate-600 hover:bg-slate-50 hover:text-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              data-agent-new
              @click="rg.startCreateAgent()"
            >
              <i class="ph ph-plus" aria-hidden="true"></i> {{ t("agents:new_agent") }}
            </button>
          </li>
          <li v-if="g.id === 'perso' && !g.agents.length" class="flex">
            <AssistantButton
              button-class="flex-1 min-h-[7.5rem] flex items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-slate-300 text-[13.5px] text-slate-600 hover:bg-slate-50 hover:text-slate-800 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              :label="t('agents:grid.create_with_assistant')"
              data-agents-assistant-vide
              @click="rg.openAssistant('agent')"
            />
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
