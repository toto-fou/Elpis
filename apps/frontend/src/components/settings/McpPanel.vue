<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpPanel.vue — MCP panel of the chat: a switch per tool category and per external server, the tools of a category one by one. -->
<script setup lang="ts">
import { computed } from "vue";

import { useSlidePanel } from "../../features/common/slide-panel";
import { useSettingsDomain } from "../../features/settings/domain";
import type { RootToolCategory } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import { reducedMotion } from "../../platform/motion";
import { categoryColors, categoryHint, categoryLabel } from "../../utils/tool-categories";
import McpPanelRow from "./McpPanelRow.vue";
import McpPanelTools from "./McpPanelTools.vue";

const settings = useSettingsDomain();
const { hooks } = useSlidePanel(() => settings.showMcpPanel);
const external = computed(() => settings.manifestServers.length + settings.pinnedServers.length);

/** Tools kept in a category that is on, when some are left out. */
function count(cat: RootToolCategory): string {
  const total = cat.tools?.length ?? 0;
  const active = settings.activeTools(cat).length;
  return settings.localTools[cat.name] && active < total ? `${active}/${total}` : "";
}

const serverIcon = (type?: string): string => (type === "stdio" ? "ph-terminal-window" : "ph-globe");
const host = (url: unknown): string => (URL.canParse(String(url)) ? new URL(String(url)).host : "");

function serverTitle({ name, type, shared }: (typeof settings.pinnedServers)[number]): string {
  if (type === "stdio") return t("settings:mcp.panel.stdio_title", { name });
  return shared ? t("settings:mcp.panel.shared_title", { name }) : name;
}
</script>

<template>
  <Transition name="volet" :css="reducedMotion()" v-bind="hooks">
    <div
      v-if="settings.settings.enable_mcp"
      v-show="settings.showMcpPanel"
      class="elpis-slide-panel elpis-panel"
    >
      <header class="elpis-panel-head">
        <i class="ph ph-plug" aria-hidden="true"></i>
        <h3>{{ t("settings:mcp.panel.title") }}</h3>
        <button
          type="button"
          class="elpis-rail-tool"
          :title="t('common:actions.close')"
          @click="settings.showMcpPanel = false"
        >
          <i class="ph ph-x" aria-hidden="true"></i>
        </button>
      </header>

      <!-- The rows after an unfolded category glide to their new place (.elpis-ligne-*): `data-open` makes the group render again. -->
      <TransitionGroup tag="div" name="elpis-ligne" class="elpis-panel-list">
        <h4 key="internal">{{ t("settings:mcp.panel.internal") }}</h4>
        <p v-if="!settings.mcpUserCategories.length" key="no-category">
          <i18next :translation="t('settings:mcp.panel.no_category')">
            <template #br><br /></template>
          </i18next>
        </p>
        <div
          v-for="cat in settings.mcpUserCategories"
          :key="cat.name"
          class="elpis-panel-category"
          :data-open="settings.openToolCats[cat.name] ? '' : null"
          :style="{ '--accent': categoryColors(cat).accent }"
        >
          <McpPanelRow
            v-model="settings.localTools[cat.name]!"
            :icon="cat.icon || 'ph-package'"
            :label="categoryLabel(cat)"
            :hint="categoryHint(cat)"
            :tile="categoryColors(cat).tile"
          >
            <button
              v-if="cat.name === 'browser' && settings.localTools[cat.name]"
              type="button"
              class="elpis-panel-button"
              :title="t('settings:mcp.panel.ax_map')"
              @click="settings.openAxModal()"
            >
              <i class="ph ph-git-branch" aria-hidden="true"></i>
            </button>
            <button
              v-if="cat.tools?.length"
              type="button"
              class="elpis-panel-button elpis-panel-open"
              :title="t('settings:mcp.panel.choose_tools')"
              :aria-label="`${t('settings:mcp.panel.choose_tools')} ${count(cat)}`"
              :aria-expanded="!!settings.openToolCats[cat.name]"
              @click="settings.toggleToolCatOpen(cat.name)"
            >
              {{ count(cat) }}<i class="ph ph-caret-right" aria-hidden="true"></i>
            </button>
          </McpPanelRow>
          <Transition name="elpis-ligne">
            <McpPanelTools v-if="settings.openToolCats[cat.name] && cat.tools?.length" :cat="cat" />
          </Transition>
          <label v-if="cat.name === 'desktop' && settings.localTools[cat.name]" class="elpis-panel-target">
            {{ t("settings:mcp.panel.target") }}
            <select
              v-model="settings.desktopActiveTarget"
              @focus="settings.ensureDesktopTargets()"
              @change="settings.setDesktopActiveTarget(settings.desktopActiveTarget)"
            >
              <option value="">{{ t("settings:mcp.panel.default_target") }}</option>
              <option v-for="target in settings.desktopTargets" :key="target.name" :value="target.name">
                {{ target.name }} ({{ target.os }})
              </option>
            </select>
          </label>
        </div>

        <h4 key="external">
          {{ t("settings:mcp.panel.external") }}
          <small v-if="external">{{ external }}</small>
          <button
            type="button"
            class="elpis-rail-tool"
            :title="t('settings:mcp.panel.manage')"
            data-precharge="mcp"
            @click="settings.openMcpManager()"
          >
            <i class="ph ph-plus" aria-hidden="true"></i>
          </button>
        </h4>
        <McpPanelRow
          v-for="srv in settings.manifestServers"
          :key="'mf:' + srv.name"
          v-model="settings.manifestTools[srv.name]!"
          :icon="serverIcon(srv.type)"
          :label="srv.name"
          :hint="srv.description"
          :title="srv.description || srv.name"
        />
        <McpPanelRow
          v-for="srv in settings.pinnedServers"
          :key="'ext:' + srv.id"
          :model-value="settings.config.active_mcp_ids.includes(srv.id)"
          :icon="serverIcon(srv.type)"
          :label="srv.name"
          :hint="host(srv.url)"
          :title="serverTitle(srv)"
          @update:model-value="settings.activateExternalServer(srv.id)"
        >
          <i
            v-if="srv.type === 'stdio'"
            class="ph ph-warning"
            role="img"
            :aria-label="t('settings:mcp.panel.stdio_label')"
          ></i>
          <i v-if="srv.shared" class="ph ph-users-three" aria-hidden="true"></i>
        </McpPanelRow>
        <p v-if="!external" key="no-server">
          {{ t("settings:mcp.panel.none_external") }}
        </p>
      </TransitionGroup>
    </div>
  </Transition>
</template>
