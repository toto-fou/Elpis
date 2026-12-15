<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/AgentDetail.vue — agent view of the Agents page: identity banner, General / Permissions / Tools / Instructions tabs and their panel. -->
<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";

import { DETAIL_TABS, formRow, stripForForm } from "../../features/agents/page";
import type { DetailTab } from "../../features/agents/page";
import { personalAgentBase } from "../../features/settings/agents";
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import CapabilityStrip from "./CapabilityStrip.vue";
import GeneralPanel from "./GeneralPanel.vue";
import InstructionsPanel from "./InstructionsPanel.vue";
import PermissionsPanel from "./PermissionsPanel.vue";
import ToolsPanel from "./ToolsPanel.vue";

const rg = useSettingsDomain();
const tab = ref<DetailTab>("general");
const tabList = useTemplateRef<HTMLElement>("tabList");

const row = computed(() => formRow(rg.agentBank, rg.agentForm));
const strip = computed(() =>
  rg.agentForm
    ? stripForForm(rg.agentForm, rg.agentFormChoices.readOnly.value, personalAgentBase(rg.mcpUserCategories))
    : null,
);
/** The Browser group of the permissions only makes sense with the Web cell granted, or unknown capabilities. */
const showBrowser = computed(
  () =>
    !strip.value ||
    strip.value.unknown ||
    strip.value.cells.some((c) => c.key === "web" && c.state === "oui"),
);
const icon = computed(() => row.value?.icon ?? "ph-robot");
const name = computed(() => rg.agentForm?.name.trim() || t("agents:new_agent"));
const description = computed(() => rg.agentForm?.description || rg.agentForm?._tplSummary || "");
type DetailState = "new" | "active" | "inactive";
const state = computed<DetailState>(() => (!row.value ? "new" : row.value.enabled ? "active" : "inactive"));
const STATE_CLASSES: Readonly<Record<DetailState, string>> = {
  active: "bg-emerald-50 text-emerald-700",
  inactive: "bg-slate-100 text-slate-600",
  new: "bg-blue-50 text-blue-700",
};
const STATE_LABELS = {
  active: "agents:state.active",
  inactive: "agents:state.inactive",
  new: "agents:state.new",
} as const satisfies Record<DetailState, TextKey>;

/** Arrows, Home and End between the tabs: focus and selection follow. */
function onKeydown(e: KeyboardEvent): void {
  const i = DETAIL_TABS.findIndex((o) => o.id === tab.value);
  const target: Record<string, number> = {
    ArrowRight: (i + 1) % DETAIL_TABS.length,
    ArrowLeft: (i + DETAIL_TABS.length - 1) % DETAIL_TABS.length,
    Home: 0,
    End: DETAIL_TABS.length - 1,
  };
  const n = target[e.key];
  if (n === undefined) return;
  e.preventDefault();
  tab.value = DETAIL_TABS[n]?.id ?? "general";
  tabList.value?.querySelectorAll<HTMLElement>('[role="tab"]')[n]?.focus();
}
</script>

<template>
  <div v-if="rg.agentForm" class="flex-1 min-h-0 overflow-y-auto px-6 py-5" data-agent-fiche>
    <div class="max-w-[860px] mx-auto flex flex-col gap-4">
      <div class="flex flex-wrap items-center gap-3.5 px-4 py-4 rounded-2xl border border-slate-200 bg-white">
        <span
          class="w-11 h-11 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"
        >
          <i class="ph text-[22px]" :class="icon" aria-hidden="true"></i>
        </span>
        <div class="flex-1 min-w-[15rem]">
          <div class="flex items-center gap-2">
            <b class="font-mono text-[17px] text-slate-900" data-agent-nom-bandeau>{{ name }}</b>
            <span
              class="px-2 py-0.5 rounded-md text-xs font-semibold"
              :class="STATE_CLASSES[state]"
              data-agent-etat-bandeau
              >{{ t(STATE_LABELS[state]) }}</span
            >
          </div>
          <p v-if="description" class="mt-0.5 text-[13px] text-slate-600 line-clamp-2">{{ description }}</p>
        </div>
        <CapabilityStrip v-if="strip" :strip="strip" />
      </div>

      <div
        v-if="rg.agentFormError"
        class="text-xs text-red-700 bg-red-500/10 rounded-lg px-3 py-2"
        role="alert"
        data-agent-erreur
      >
        {{ rg.agentFormError }}
      </div>

      <div
        ref="tabList"
        role="tablist"
        :aria-label="t('agents:detail.sections')"
        class="flex gap-1 border-b border-slate-200"
        @keydown="onKeydown"
      >
        <button
          v-for="o in DETAIL_TABS"
          :id="'agent-onglet-' + o.id"
          :key="o.id"
          type="button"
          role="tab"
          class="min-h-10 px-3.5 -mb-px border-b-2 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-t"
          :class="
            tab === o.id
              ? 'border-blue-600 font-semibold text-slate-900'
              : 'border-transparent font-medium text-slate-600 hover:text-slate-800'
          "
          :aria-selected="tab === o.id ? 'true' : 'false'"
          :aria-controls="'agent-panneau-' + o.id"
          :tabindex="tab === o.id ? 0 : -1"
          :title="t(o.hint)"
          :data-agent-onglet="o.id"
          @click="tab = o.id"
        >
          {{ t(o.label) }}
        </button>
      </div>

      <div
        :id="'agent-panneau-' + tab"
        role="tabpanel"
        :aria-labelledby="'agent-onglet-' + tab"
        class="px-5 py-4 rounded-2xl border border-slate-200 bg-white"
        :data-agent-panneau="tab"
      >
        <GeneralPanel v-if="tab === 'general'" />
        <PermissionsPanel v-else-if="tab === 'droits'" :browser="showBrowser" />
        <ToolsPanel v-else-if="tab === 'outils'" />
        <InstructionsPanel v-else />
      </div>
    </div>
  </div>
</template>
