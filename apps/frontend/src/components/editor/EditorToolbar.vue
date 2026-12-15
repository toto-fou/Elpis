<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/EditorToolbar.vue — editor header bar: explorer, code and web modes, tabs, preview target, quota, "+" menu, fullscreen and close. -->
<script setup lang="ts">
import { computed } from "vue";

import EditorMenu from "./EditorMenu.vue";
import EditorTabs from "./EditorTabs.vue";
import { useEditorDomain } from "../../features/editor/domain";
import type { TabStripCommands } from "../../features/editor/state";
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const skinned = computed(() => ed.editorUi === "skin");
</script>

<template>
  <div class="h-9 bg-[#252526] flex items-center shrink-0 border-b border-black/20 elpis-ed-barre">
    <button
      :aria-label="t('editor:toolbar.toggle_explorer')"
      :title="t('editor:toolbar.explorer')"
      class="w-9 h-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/5 transition border-r border-white/5"
      @click="ed.showExplorer = !ed.showExplorer"
    >
      <i class="ph ph-sidebar-simple text-sm"></i>
    </button>
    <div class="flex items-center h-full px-1 border-r border-white/5 gap-0.5 elpis-ed-modes">
      <button
        :class="ed.editorMode === 'code' ? 'text-white bg-white/10' : 'text-slate-400 hover:bg-white/5'"
        class="px-2 py-0.5 rounded text-[11px] font-bold flex items-center gap-1 transition"
        @click="ed.editorMode = 'code'"
      >
        <i class="ph ph-code"></i> {{ t("editor:toolbar.code") }}
      </button>
      <button
        v-if="ed.settings.enable_preview"
        :class="
          ed.editorMode === 'preview' ? 'text-blue-400 bg-blue-500/10' : 'text-slate-400 hover:bg-white/5'
        "
        class="px-2 py-0.5 rounded text-[11px] font-bold flex items-center gap-1 transition"
        @click="ed.editorMode = 'preview'"
      >
        <i class="ph ph-browser"></i> {{ t("editor:toolbar.web") }}
      </button>
    </div>

    <EditorTabs
      :ref="(el) => (ed.tabStripRef = el as TabStripCommands | null)"
      v-model:hidden-count="ed.hiddenTabsCount"
      v-model:overflow-open="ed.showTabsOverflow"
      :visible="ed.editorMode === 'code'"
      :tabs="ed.openTabs"
      :active="ed.activeTabPath"
      :dirty="ed.dirtyTabs"
      :right-tab="ed.splitView ? ed.splitTabPath : null"
      :hints="ed.tabHints"
      :file-meta="ed.tabIcon"
      @activate="ed.onTabActivate"
      @switch-to="ed.switchTab"
      @close="ed.closeTab"
      @menu="ed.openTabCtxMenu"
      @reorder="ed.reorderTabs"
      @pick="ed.pickTabFromOverflow"
    ></EditorTabs>
    <div v-show="ed.editorMode === 'preview'" class="flex-1 flex px-3 items-center gap-1.5">
      <div
        class="flex items-center rounded border border-white/10 overflow-hidden shrink-0 text-[10.5px]"
        role="group"
        :aria-label="t('editor:toolbar.preview_source')"
      >
        <button
          :title="t('editor:toolbar.source_file_title')"
          :aria-pressed="ed.previewSource === 'file'"
          class="px-2 py-0.5 flex items-center gap-1 transition-colors"
          :class="
            ed.previewSource === 'file'
              ? 'bg-blue-500/20 text-blue-300'
              : 'text-slate-500 hover:text-slate-300'
          "
          @click="ed.previewSource = 'file'"
        >
          <i class="ph ph-file-html"></i> {{ t("editor:toolbar.source_file") }}
        </button>
        <button
          :title="t('editor:toolbar.source_server_title')"
          :aria-pressed="ed.previewSource === 'server'"
          class="px-2 py-0.5 flex items-center gap-1 border-l border-white/10 transition-colors"
          :class="
            ed.previewSource === 'server'
              ? 'bg-blue-500/20 text-blue-300'
              : 'text-slate-500 hover:text-slate-300'
          "
          @click="ed.previewSource = 'server'"
        >
          <i class="ph ph-plugs-connected"></i> {{ t("editor:toolbar.source_server") }}
        </button>
      </div>
      <div
        class="flex items-center bg-[#1e1e1e] w-full rounded border border-white/10 px-2 py-0.5 text-[11px] text-slate-400"
      >
        <template v-if="ed.previewSource === 'file'">
          <i class="ph ph-link mr-1.5"></i>
          <input
            v-model="ed.previewPath"
            :aria-label="t('editor:toolbar.preview_path')"
            class="bg-transparent border-none outline-none flex-1 font-mono text-slate-300"
            :placeholder="t('editor:toolbar.path_placeholder')"
          />
        </template>
        <template v-else>
          <i class="ph ph-globe-hemisphere-west mr-1.5"></i>

          <input
            v-model="ed.previewServerUrl"
            :aria-label="t('editor:toolbar.server_address')"
            :placeholder="t('editor:toolbar.server_placeholder')"
            class="bg-transparent border-none outline-none flex-1 font-mono text-slate-300"
            @keydown.enter="ed.commitPreviewServerUrl"
            @blur="ed.commitPreviewServerUrl"
          />
          <span
            v-if="ed.previewServerHostWarn"
            class="shrink-0 text-amber-400 ml-1"
            :title="t('editor:toolbar.host_ignored', { host: ed.previewServerHostWarn })"
          >
            <i class="ph ph-warning"></i>
          </span>
        </template>
        <button
          :title="t('common:actions.reload')"
          class="hover:text-blue-400 ml-1.5"
          @click="ed.reloadPreview"
        >
          <i class="ph ph-arrows-clockwise"></i>
        </button>
      </div>
    </div>
    <div class="flex items-center px-1 gap-0.5 h-full border-l border-white/5">
      <div
        v-if="ed.sandboxQuota && ed.sandboxQuota.quota_mb > 0"
        class="flex items-center gap-1.5 px-2 h-full elpis-ed-quota"
        :title="
          t('editor:toolbar.quota', {
            used: formatNumber(ed.sandboxQuota.used_mb),
            quota: formatNumber(ed.sandboxQuota.quota_mb),
          })
        "
      >
        <div class="relative w-20 h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div
            class="absolute inset-y-0 left-0 right-0 rounded-full transition-transform duration-500"
            :class="
              ed.sandboxQuota.pct >= 90
                ? 'bg-red-500'
                : ed.sandboxQuota.pct >= 70
                  ? 'bg-amber-400'
                  : 'bg-emerald-500'
            "
            :style="{ transformOrigin: 'left', transform: 'scaleX(' + ed.sandboxQuota.pct / 100 + ')' }"
          ></div>
        </div>
        <span
          class="text-[10px] font-mono tabular-nums"
          :class="
            ed.sandboxQuota.pct >= 90
              ? 'text-red-400'
              : ed.sandboxQuota.pct >= 70
                ? 'text-amber-400'
                : 'text-slate-500'
          "
        >
          {{ ed.sandboxQuota.pct }}%
        </span>
      </div>

      <button
        v-if="skinned"
        class="text-slate-400 hover:text-white w-7 h-7 flex items-center justify-center rounded hover:bg-white/5"
        :aria-pressed="ed.showTerminal ? 'true' : 'false'"
        :title="t('editor:toolbar.terminal_title')"
        :aria-label="t('editor:shortcuts.view.terminal')"
        @click="ed.toggleTerminal()"
      >
        <i class="ph ph-terminal-window text-sm"></i>
      </button>
      <EditorMenu />
      <button
        class="text-slate-400 hover:text-white w-7 h-7 flex items-center justify-center rounded hover:bg-white/5"
        :class="ed.editorFullscreen ? 'text-yellow-400 bg-yellow-500/10' : ''"
        :title="ed.editorFullscreen ? t('editor:toolbar.exit_fullscreen') : t('editor:toolbar.fullscreen')"
        @click="ed.toggleEditorFullscreen"
      >
        <i class="ph text-sm" :class="ed.editorFullscreen ? 'ph-arrows-in' : 'ph-arrows-out'"></i>
      </button>
      <button
        class="text-slate-400 hover:text-white w-7 h-7 flex items-center justify-center rounded hover:bg-white/5"
        :title="t('common:actions.close')"
        @click="
          ed.editorFullscreen = false;
          ed.showEditor = false;
        "
      >
        <i class="ph ph-x text-sm"></i>
      </button>
    </div>
  </div>
</template>
