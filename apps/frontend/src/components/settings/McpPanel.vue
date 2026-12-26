<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/settings/McpPanel.vue — template migrated from includes/main/panel_mcp.html. -->
<script setup lang="ts">
import { useSlidePanel } from "../../features/common/slide-panel";
import { useSettingsDomain } from "../../features/settings/domain";
import { t } from "../../platform/i18n";
import { reducedMotion } from "../../platform/motion";
import { categoryLabel } from "../../utils/tool-categories";

const settings = useSettingsDomain();
const { hooks: hooks } = useSlidePanel(() => settings.showMcpPanel);
</script>

<template>
  <Transition name="volet" :css="reducedMotion()" v-bind="hooks">
    <div
      v-if="settings.settings.enable_mcp"
      v-show="settings.showMcpPanel"
      class="elpis-slide-panel w-[280px] h-full shrink-0 flex flex-col bg-slate-50 z-20 border-l border-slate-200 rounded-l-[10px] overflow-hidden"
    >
      <div class="h-16 flex items-center justify-between px-4 border-b border-slate-200 shrink-0 bg-white">
        <h3 class="font-bold text-slate-800 flex items-center gap-2 text-sm">
          <i class="ph ph-plug text-blue-600 text-lg"></i> {{ t("settings:mcp.panel.title") }}
        </h3>
        <button
          class="text-slate-400 hover:text-slate-800 p-1 hover:bg-slate-100 rounded-md transition-colors"
          @click="settings.showMcpPanel = false"
        >
          <i class="ph ph-x text-base"></i>
        </button>
      </div>

      <div class="flex-1 overflow-y-auto p-4 custom-scrollbar space-y-6">
        <div class="bg-white p-3.5 rounded-xl shadow-sm border border-slate-200">
          <div class="text-xs font-semibold text-slate-500 mb-3">{{ t("settings:mcp.panel.internal") }}</div>

          <div
            v-if="settings.mcpUserCategories.length === 0"
            class="text-center py-3 text-xs text-slate-400 italic"
          >
            <i18next :translation="t('settings:mcp.panel.no_category')">
              <template #br><br /></template>
            </i18next>
          </div>

          <div v-else class="space-y-1.5">
            <template v-for="cat in settings.mcpUserCategories" :key="cat.name">
              <!-- Browser: the row is not a label (AX button), the label toggles the switch. -->
              <component
                :is="cat.name === 'browser' ? 'div' : 'label'"
                class="flex items-center gap-2 p-1.5 hover:bg-slate-50 rounded-lg transition-colors"
                :class="cat.name === 'browser' ? '' : 'cursor-pointer group'"
              >
                <span
                  class="text-xs font-semibold text-slate-700 flex items-center gap-2.5 cursor-pointer flex-1 min-w-0"
                  @click="
                    cat.name === 'browser' && (settings.localTools[cat.name] = !settings.localTools[cat.name])
                  "
                >
                  <div
                    class="w-6 h-6 rounded flex items-center justify-center shrink-0"
                    :class="settings.mcpCategoryBgClass(cat)"
                  >
                    <i class="ph text-sm" :class="cat.icon || 'ph-package'"></i>
                  </div>
                  <span class="truncate">{{ categoryLabel(cat) }}</span>
                </span>
                <span v-if="settings.catToolsCount(cat)" class="text-xs text-slate-400 shrink-0">{{
                  settings.catToolsCount(cat)
                }}</span>
                <span
                  v-if="settings.localTools[cat.name] && (cat.tools || []).length"
                  role="button"
                  tabindex="0"
                  :title="t('settings:mcp.panel.choose_tools')"
                  class="w-6 h-6 flex items-center justify-center rounded hover:bg-slate-100 text-slate-400 hover:text-slate-700 transition-colors shrink-0 cursor-pointer"
                  @click.prevent.stop="settings.toggleToolCatOpen(cat.name)"
                  @keydown.enter.prevent.stop="settings.toggleToolCatOpen(cat.name)"
                  @keydown.space.prevent.stop="settings.toggleToolCatOpen(cat.name)"
                >
                  <i
                    class="ph ph-caret-right text-sm transition-transform"
                    :class="settings.openToolCats[cat.name] ? 'rotate-90' : ''"
                  ></i>
                </span>
                <button
                  v-if="cat.name === 'browser' && settings.localTools[cat.name]"
                  type="button"
                  :title="t('settings:mcp.panel.ax_map')"
                  class="w-6 h-6 flex items-center justify-center rounded hover:bg-blue-100 text-slate-400 hover:text-blue-600 transition-colors shrink-0"
                  @click="settings.openAxModal()"
                >
                  <i class="ph ph-git-branch text-sm"></i>
                </button>
                <component
                  :is="cat.name === 'browser' ? 'label' : 'span'"
                  class="relative inline-flex items-center cursor-pointer shrink-0"
                >
                  <input v-model="settings.localTools[cat.name]" type="checkbox" class="sr-only peer" />
                  <div class="set-switch-track block" :class="settings.mcpCategoryToggleClass(cat)"></div>
                </component>
              </component>

              <div
                v-if="
                  settings.localTools[cat.name] && settings.openToolCats[cat.name] && (cat.tools || []).length
                "
                class="pl-9 pr-1.5 pb-2 -mt-0.5"
              >
                <div v-if="settings.catToolsCount(cat)" class="flex items-center pb-1">
                  <button
                    type="button"
                    class="text-xs text-slate-400 hover:text-blue-600 transition-colors"
                    @click="settings.resetCatTools(cat)"
                  >
                    {{ t("settings:mcp.panel.all") }}
                  </button>
                </div>
                <label
                  v-for="tool in cat.tools"
                  :key="tool.name"
                  class="flex items-center gap-2 py-0.5 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    :checked="settings.isToolOn(tool.name)"
                    class="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 cursor-pointer shrink-0"
                    @change="settings.toggleTool(tool.name)"
                  />
                  <span
                    class="text-xs truncate flex-1 min-w-0"
                    :class="settings.isToolOn(tool.name) ? 'text-slate-600' : 'text-slate-400 line-through'"
                    >{{ tool.title || tool.name }}</span
                  >

                  <span
                    role="button"
                    tabindex="0"
                    :title="t('settings:mcp.panel.tool_detail')"
                    class="w-4 h-4 flex items-center justify-center rounded text-slate-300 hover:text-blue-600 hover:bg-blue-50 transition-colors shrink-0 cursor-pointer"
                    @click.prevent.stop="settings.openToolInfo(tool, cat)"
                    @keydown.enter.prevent.stop="settings.openToolInfo(tool, cat)"
                    @keydown.space.prevent.stop="settings.openToolInfo(tool, cat)"
                  >
                    <i class="ph ph-info text-xs"></i>
                  </span>
                </label>
              </div>

              <div
                v-if="cat.name === 'desktop' && settings.localTools[cat.name]"
                class="pl-9 pr-1.5 pb-2 -mt-0.5"
              >
                <div class="flex items-center gap-2">
                  <span class="text-xs text-slate-400 shrink-0">{{ t("settings:mcp.panel.target") }}</span>
                  <select
                    v-model="settings.desktopActiveTarget"
                    class="flex-1 min-w-0 text-xs bg-white border border-slate-200 rounded-md px-2 py-1 outline-none focus:ring-1 focus:ring-blue-500"
                    @focus="settings.ensureDesktopTargets()"
                    @change="settings.setDesktopActiveTarget(settings.desktopActiveTarget)"
                  >
                    <option value="">{{ t("settings:mcp.panel.default_target") }}</option>
                    <option v-for="target in settings.desktopTargets" :key="target.name" :value="target.name">
                      {{ target.name }} ({{ target.os }})
                    </option>
                  </select>
                </div>
              </div>
            </template>
          </div>
        </div>

        <div
          v-if="settings.manifestServers && settings.manifestServers.length > 0"
          class="bg-white p-3.5 rounded-xl shadow-sm border border-slate-200"
        >
          <div class="text-xs font-semibold text-slate-500 mb-3">{{ t("settings:mcp.panel.declared") }}</div>
          <div class="space-y-1">
            <label
              v-for="srv in settings.manifestServers"
              :key="'mf-' + srv.name"
              class="flex items-center justify-between cursor-pointer group p-1.5 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <span
                class="text-xs font-semibold text-slate-700 flex items-center gap-2 truncate pr-2"
                :title="srv.description || srv.name"
              >
                <div
                  class="w-6 h-6 rounded flex items-center justify-center bg-slate-50 text-slate-500 shrink-0"
                >
                  <i class="ph" :class="srv.type === 'stdio' ? 'ph-terminal-window' : 'ph-globe'"></i>
                </div>
                <span class="truncate">{{ srv.name }}</span>
              </span>
              <div class="relative inline-flex items-center shrink-0">
                <input v-model="settings.manifestTools[srv.name]" type="checkbox" class="sr-only peer" />
                <div
                  class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"
                ></div>
              </div>
            </label>
          </div>
        </div>

        <div class="bg-white p-3.5 rounded-xl shadow-sm border border-slate-200">
          <div class="flex justify-between items-center mb-2">
            <span class="text-xs font-semibold text-slate-500">{{ t("settings:mcp.panel.external") }}</span>
            <div class="flex items-center gap-1">
              <span
                v-if="settings.pinnedServers.length > 0"
                class="bg-blue-50 text-blue-600 text-xs font-bold px-1.5 py-0.5 rounded"
                >{{ settings.pinnedServers.length }}</span
              >
              <button
                type="button"
                class="w-6 h-6 flex items-center justify-center rounded hover:bg-blue-100 text-slate-400 hover:text-blue-600 transition-colors"
                :title="t('settings:mcp.panel.manage')"
                :aria-label="t('settings:mcp.panel.manage')"
                data-precharge="mcp"
                @click="settings.openMcpManager()"
              >
                <i class="ph ph-plus text-xs font-bold" aria-hidden="true"></i>
              </button>
            </div>
          </div>

          <div v-if="settings.pinnedServers.length > 0" class="space-y-1">
            <label
              v-for="srv in settings.pinnedServers"
              :key="srv.id"
              class="flex items-center justify-between cursor-pointer group p-1.5 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <span
                class="text-xs font-semibold text-slate-700 flex items-center gap-2 truncate pr-2"
                :title="
                  srv.type === 'stdio'
                    ? t('settings:mcp.panel.stdio_title', { name: srv.name })
                    : srv.shared
                      ? t('settings:mcp.panel.shared_title', { name: srv.name })
                      : srv.name
                "
              >
                <div
                  class="w-6 h-6 rounded flex items-center justify-center bg-slate-50 text-slate-500 shrink-0"
                >
                  <i class="ph" :class="srv.type === 'stdio' ? 'ph-terminal-window' : 'ph-globe'"></i>
                </div>
                <span class="truncate">{{ srv.name }}</span>
                <i
                  v-if="srv.type === 'stdio'"
                  class="ph ph-warning text-amber-600 shrink-0"
                  role="img"
                  :aria-label="t('settings:mcp.panel.stdio_label')"
                ></i>
                <i v-if="srv.shared" class="ph ph-users-three text-slate-400 shrink-0" aria-hidden="true"></i>
              </span>
              <div class="relative inline-flex items-center shrink-0">
                <input
                  type="checkbox"
                  :checked="settings.config.active_mcp_ids.includes(srv.id)"
                  class="sr-only peer"
                  @change="settings.activateExternalServer(srv.id)"
                />
                <div
                  class="set-switch-track block peer-checked:bg-blue-600 peer-checked:border-blue-600"
                ></div>
              </div>
            </label>
          </div>
          <div v-else class="text-center py-3 text-xs text-slate-400">
            {{ t("settings:mcp.panel.none_external") }}
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>
