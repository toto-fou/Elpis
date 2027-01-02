<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/admin/SubagentsPage.vue — Assistant › Subagents: what each type may write and whether it thinks, then the limits. -->
<script setup lang="ts">
import { AGENT_TYPES } from "../../features/admin/agent-types";
import { useAdminDomain } from "../../features/admin/domain";
import { t } from "../../platform/i18n";
import ChoiceList from "./ChoiceList.vue";
import ServicePage from "./ServicePage.vue";

type AgentType = keyof typeof AGENT_TYPES;
const adm = useAdminDomain();
type ReadOnly = "no" | "default" | "forced";
const READ_ONLY: { value: ReadOnly; text: string }[] = [
  { value: "no", text: t("admin:settings.no") },
  { value: "default", text: t("admin:subagents.by_default") },
  { value: "forced", text: t("admin:subagents.forced") },
];
const THINKING = [
  { value: "off" as const, text: t("admin:settings.no") },
  { value: "on" as const, text: t("admin:settings.yes") },
  { value: "inherit" as const, text: t("admin:subagents.as_chat") },
];

function readOnly(type: AgentType): ReadOnly {
  const { defaults, forced } = adm.agentsConfig.read_only;
  if (forced[type]) return "forced";
  return defaults[type] ? "default" : "no";
}
function setReadOnly(type: AgentType, mode: ReadOnly): void {
  const { defaults, forced } = adm.agentsConfig.read_only;
  forced[type] = mode === "forced";
  if (mode !== "forced") defaults[type] = mode === "default";
}
</script>

<template>
  <ServicePage>
    <template #first>
      <table class="sv-table sv-table--agents">
        <thead>
          <tr>
            <th scope="col">{{ t("admin:subagents.type") }}</th>
            <th scope="col" :title="t('admin:subagents.read_only_help')">
              {{ t("admin:settings.agents.read_only") }}
            </th>
            <th scope="col" :title="t('admin:subagents.thinking_help')">
              {{ t("admin:settings.agents.thinking") }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(text, type) in AGENT_TYPES" :key="type">
            <th scope="row">
              {{ t(text.label) }}<span class="adm-unit">{{ t(text.hint) }}</span>
            </th>
            <td data-field="agents:read_only">
              <ChoiceList
                :aria-label="`${t('admin:settings.agents.read_only')}, ${t(text.label)}`"
                :model-value="readOnly(type)"
                :options="READ_ONLY"
                @update:model-value="setReadOnly(type, $event)"
              />
            </td>
            <td data-field="agents:thinking.defaults">
              <ChoiceList
                v-model="adm.agentsConfig.thinking.defaults[type]"
                :aria-label="`${t('admin:settings.agents.thinking')}, ${t(text.label)}`"
                :options="THINKING"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </template>
  </ServicePage>
</template>
