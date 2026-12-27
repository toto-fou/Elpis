<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpPanelTools.vue — tools of a category in the MCP panel, on the branches of a tree: a box for all, then one each. -->
<script setup lang="ts">
import { computed } from "vue";

import { useSettingsDomain } from "../../features/settings/domain";
import type { RootToolCategory } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import { categoryLabel } from "../../utils/tool-categories";

const { cat } = defineProps<{ cat: RootToolCategory }>();
const settings = useSettingsDomain();
const names = computed(() => (cat.tools ?? []).map((tool) => tool.name));
const active = computed({
  get: () => settings.activeTools(cat),
  set: (kept: string[]) => settings.setActiveTools(cat, kept),
});
const all = computed(() => active.value.length === names.value.length);
</script>

<template>
  <div class="elpis-panel-tools" role="group" :aria-label="categoryLabel(cat)">
    <div>
      <label>
        <input
          type="checkbox"
          class="sr-only"
          :checked="all"
          :indeterminate="!all && active.length > 0"
          @change="active = all ? [] : names"
        />
        <i class="ph elpis-rail-check" :class="all ? 'ph-check' : 'ph-minus'" aria-hidden="true"></i>
        <span>{{ t("settings:mcp.panel.all") }}</span>
      </label>
    </div>
    <div v-for="tool in cat.tools" :key="tool.name">
      <label>
        <input v-model="active" type="checkbox" class="sr-only" :value="tool.name" />
        <i class="ph ph-check elpis-rail-check" aria-hidden="true"></i>
        <span>{{ tool.title || tool.name }}</span>
      </label>
      <button
        type="button"
        class="elpis-panel-button"
        :title="t('settings:mcp.panel.tool_detail')"
        @click="settings.openToolInfo(tool, cat)"
      >
        <i class="ph ph-info" aria-hidden="true"></i>
      </button>
    </div>
  </div>
</template>
