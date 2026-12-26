<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/agents/ToolsPanel.vue — Tools tab of the detail view: tickable tool categories, then the agent's MCP servers. -->
<script setup lang="ts">
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import { categoryLabel } from "../../utils/tool-categories";
import ToolRow from "./ToolRow.vue";

const rg = useSettingsDomain();
</script>

<template>
  <div v-if="rg.agentForm" class="flex flex-col gap-3">
    <span
      class="text-[13px] font-semibold text-slate-800"
      :title="
        rg.agentForm._template
          ? t('agents:tools.categories_hint_shipped')
          : t('agents:tools.categories_hint_personal')
      "
      >{{ t("agents:tools.categories") }}</span
    >
    <p v-if="(rg.mcpUserCategories || []).length === 0" class="text-xs text-slate-500 italic">
      {{ t("agents:tools.no_categories") }}
    </p>
    <div v-else class="grid gap-2 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]" data-agent-categories>
      <ToolRow
        v-for="cat in rg.mcpUserCategories"
        :key="cat.name"
        :label="categoryLabel(cat)"
        :icon="cat.icon || 'ph-package'"
        :checked="rg.agentForm.tool_categories.includes(cat.name)"
        :data-agent-cat="cat.name"
        @toggle="rg.toggleAgentCat(cat.name)"
      />
    </div>
    <template v-if="(rg.agentMcpChoices || []).length">
      <span class="mt-2 text-[13px] font-semibold text-slate-800" :title="t('agents:tools.mcp_hint')">{{
        t("agents:tools.mcp_servers")
      }}</span>
      <div class="grid gap-2 grid-cols-[repeat(auto-fit,minmax(180px,1fr))]" data-agent-serveurs>
        <ToolRow
          v-for="srv in rg.agentMcpChoices"
          :key="srv.id"
          :label="srv.name || srv.id"
          icon="ph-plug"
          :checked="rg.agentForm.mcp_server_ids.includes(srv.id)"
          :data-agent-mcp="srv.id"
          @toggle="rg.toggleAgentMcp(srv.id)"
        />
      </div>
    </template>
  </div>
</template>
