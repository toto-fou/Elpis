<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/EditorPage.vue — editor page: splitter with the chat, editor column (bar, banners, explorer, editing area, terminal, status bar), quick open, tab menu and shortcuts help. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

import ShortcutsHelp from "./ShortcutsHelp.vue";
import EditorBanners from "./EditorBanners.vue";
import EditorToolbar from "./EditorToolbar.vue";
import StatusBar from "./StatusBar.vue";
import EditorExplorer from "./EditorExplorer.vue";
import TabMenu from "./TabMenu.vue";
import QuickOpen from "./QuickOpen.vue";
import TerminalPanel from "./TerminalPanel.vue";
import EditorArea from "./EditorArea.vue";
import { useSlidePanel } from "../../features/common/slide-panel";
import { explorerOverlaid, trackWidth } from "../../features/editor/layers";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
// The splitter stays until the panel's exit ends: the chat column is laid out only once.
const root = ref<HTMLElement | null>(null);
const panel = useSlidePanel(
  () => ed.showEditor && !!ed.settings.enable_editor,
  undefined,
  () => root.value,
);
const { expanded: expandedState } = panel;
const hooks = {
  ...panel.hooks,
  // Panel at its width before the content enters: Monaco, laid out hidden (0 × 0) or at another size, takes it back.
  onEnter(el: Element): void {
    panel.hooks.onEnter(el);
    ed.robustLayout();
  },
};
const skinned = computed(() => ed.editorUi === "skin");
const narrow = ref(false);
let stopTracking: (() => void) | null = null;
onMounted(() => {
  if (root.value) stopTracking = trackWidth(root.value, (l) => (narrow.value = l > 0 && l < 600));
});
onBeforeUnmount(() => stopTracking?.());
// Narrow window: the explorer is overlaid on the code, it folds as soon as a file opens.
watch(
  () => ed.activeTabPath,
  () => {
    if (skinned.value && explorerOverlaid()) ed.showExplorer = false;
  },
);
</script>

<template>
  <!-- eslint-disable vue/multiline-html-element-content-newline -->
  <div
    v-if="expandedState && !ed.editorFullscreen"
    class="w-1 hover:w-1.5 cursor-col-resize flex-shrink-0 z-40 transition-colors group relative"
    :class="[
      skinned ? 'elpis-separateur-ed2' : 'bg-slate-700 hover:bg-blue-500',
      { 'elpis-splitter-light': !skinned && ed.settings.editor_dark_mode === false },
    ]"
    :title="t('editor:page.resize')"
    @mousedown="ed.editorSplitStart"
    @touchstart.prevent="ed.editorSplitStart"
  >
    <div class="absolute inset-y-0 -left-1 -right-1"></div>
  </div>
  <Transition name="volet" v-bind="hooks">
    <div
      v-show="ed.showEditor && ed.settings.enable_editor"
      ref="root"
      class="elpis-slide-panel flex flex-col h-full relative z-30"
      data-editor-root
      :inert="ed.showEditor && ed.settings.enable_editor ? undefined : true"
      :data-interface="skinned ? 'skin' : 'classic'"
      :class="[
        ed.editorFullscreen ? 'editor-fullscreen' : '',
        skinned
          ? [
              'ed2',
              ed.settings.editor_dark_mode === false ? 'ed2--papier' : 'ed2--encre',
              narrow ? 'ed2--etroit' : '',
            ]
          : ['bg-[#1e1e1e]', ed.settings.editor_dark_mode === false ? 'elpis-editor-light' : ''],
      ]"
      :style="{
        width: ed.editorFullscreen ? '100%' : ed.settings.editor_ratio + '%',
        flexGrow: ed.editorFullscreen ? 1 : 0,
      }"
    >
      <button
        v-if="ed.editorFullscreen && ed.showEscapeHint"
        :title="t('editor:page.exit_fullscreen')"
        class="absolute top-2.5 right-3 z-40 flex items-center gap-1.5 bg-slate-800/85 border border-white/10 text-slate-200 text-[11px] font-medium px-2.5 py-1.5 rounded-lg shadow-lg backdrop-blur-sm hover:bg-slate-700/90 transition-colors"
        @click="ed.toggleEditorFullscreen"
      >
        <i class="ph ph-keyboard text-xs"></i>
        <i18next tag="span" :translation="t('editor:page.exit_hint')">
          <template #key
            ><kbd class="font-mono font-semibold">{{ t("editor:page.escape_key") }}</kbd></template
          >
        </i18next>
      </button>

      <div class="w-full h-full flex flex-col min-w-[300px]">
        <EditorToolbar />

        <EditorBanners />

        <div class="flex-1 flex overflow-hidden elpis-ed-corps">
          <EditorExplorer />
          <div
            v-if="skinned && ed.showExplorer"
            class="ed2-voile"
            aria-hidden="true"
            @click="ed.showExplorer = false"
          ></div>

          <div
            v-show="ed.showExplorer"
            class="w-1 hover:w-1.5 bg-transparent hover:bg-blue-500 cursor-col-resize flex-shrink-0 transition-colors relative group elpis-ed-poignee"
            :title="t('editor:page.resize_explorer')"
            @mousedown="ed.explorerResizeStart"
            @touchstart.prevent="ed.explorerResizeStart"
          >
            <div class="absolute inset-y-0 -left-1 -right-1"></div>
          </div>

          <div class="flex-1 flex flex-col bg-[#1e1e1e] min-w-0">
            <EditorArea />

            <TerminalPanel />

            <StatusBar></StatusBar>
          </div>
        </div>
      </div>
    </div>
  </Transition>
  <QuickOpen></QuickOpen>
  <TabMenu
    :open="ed.tabCtxMenu.show"
    :x="ed.tabCtxMenu.x"
    :y="ed.tabCtxMenu.y"
    :path="ed.tabCtxMenu.path"
    :tab-count="ed.openTabs.length"
    :pinned="ed.tabIsPinned(ed.tabCtxMenu.path)"
    :viewer="ed.officeIsViewerPath(ed.tabCtxMenu.path)"
    :dirty-count="ed.dirtyTabs.size"
    @dismiss="ed.closeTabCtxMenu"
    @close="ed.closeTab"
    @close-others="ed.closeOtherTabs"
    @close-right="ed.closeTabsToRight"
    @close-all="ed.closeAllTabs"
    @split="ed.openInSplit"
    @copy="ed.copyTabPath"
    @reveal="ed.revealActiveInTree"
    @pin="ed.togglePinTab"
    @attach="ed.attachToChat"
    @save-all="ed.saveAllTabs"
  ></TabMenu>
  <ShortcutsHelp></ShortcutsHelp>
</template>
