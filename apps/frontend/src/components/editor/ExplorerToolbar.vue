<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/ExplorerToolbar.vue — explorer actions: new file or folder, import, hidden files, locate, collapse all, refresh. -->
<script setup lang="ts">
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";

const ed = useEditorDomain();
</script>

<template>
  <div
    class="relative px-2 py-1.5 flex justify-between items-center shrink-0 border-b border-white/5 elpis-ed-actions"
  >
    <div class="flex gap-0.5 flex-1 justify-end min-w-0 overflow-hidden">
      <button
        :title="t('editor:explorer.new_file')"
        :aria-label="t('editor:explorer.new_file')"
        class="hover:text-white p-1 rounded hover:bg-white/5 text-slate-500"
        @click="ed.createFile()"
      >
        <i class="ph ph-file-plus text-sm"></i>
      </button>
      <button
        :title="t('editor:files_menu.new_folder')"
        :aria-label="t('editor:files_menu.new_folder')"
        class="hover:text-white p-1 rounded hover:bg-white/5 text-slate-500"
        @click="ed.createFolder()"
      >
        <i class="ph ph-folder-plus text-sm"></i>
      </button>
      <button
        class="hover:text-white p-1 rounded hover:bg-white/5 text-slate-500"
        :title="t('editor:explorer.import')"
        :aria-label="t('editor:explorer.import')"
        :aria-expanded="ed.showImportMenu ? 'true' : 'false'"
        @click.stop="ed.showImportMenu = !ed.showImportMenu"
      >
        <i class="ph ph-upload-simple text-sm"></i>
      </button>
      <button
        :title="ed.showHiddenFiles ? t('editor:explorer.hide_hidden') : t('editor:explorer.show_hidden')"
        :aria-pressed="ed.showHiddenFiles ? 'true' : 'false'"
        class="p-1 rounded hover:bg-white/5"
        :class="ed.showHiddenFiles ? 'text-blue-400 hover:text-blue-300' : 'text-slate-500 hover:text-white'"
        @click="ed.toggleHiddenFiles()"
      >
        <i class="ph text-sm" :class="ed.showHiddenFiles ? 'ph-eye' : 'ph-eye-slash'"></i>
      </button>
      <button
        :disabled="!ed.activeTabPath"
        :title="t('editor:explorer.reveal_title')"
        :aria-label="t('editor:files_menu.reveal')"
        class="hover:text-white p-1 rounded hover:bg-white/5 text-slate-500 disabled:opacity-30"
        @click="ed.revealActiveInTree()"
      >
        <i class="ph ph-crosshair text-sm"></i>
      </button>
      <button
        :title="t('editor:files_menu.collapse_all')"
        :aria-label="t('editor:files_menu.collapse_all')"
        class="hover:text-white p-1 rounded hover:bg-white/5 text-slate-500"
        @click="ed.collapseAllFolders()"
      >
        <i class="ph ph-arrows-in-line-vertical text-sm"></i>
      </button>
      <button
        :title="t('editor:files_menu.refresh')"
        :aria-label="t('editor:explorer.refresh_tree')"
        class="hover:text-white p-1 rounded hover:bg-white/5 text-slate-500"
        @click="ed.loadSandboxFiles"
      >
        <i class="ph ph-arrow-clockwise text-sm" :class="{ 'animate-spin': ed.isLoadingFiles }"></i>
      </button>
    </div>
    <!-- Menu outside the toolbar: its overflow-hidden clipped it, and the click fell on the veil. -->
    <div v-if="ed.showImportMenu" class="fixed inset-0 z-40" @click="ed.showImportMenu = false"></div>
    <TransitionMenu>
      <div
        v-if="ed.showImportMenu"
        class="menu-ancre-droite absolute right-2 top-full mt-1 w-36 bg-[#1e1e1e] border border-white/10 rounded-lg shadow-xl z-50 py-1 overflow-hidden"
      >
        <button
          class="w-full text-left px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10 flex items-center gap-2"
          @click="ed.triggerSandboxImport('file')"
        >
          <i class="ph ph-files text-blue-400"></i> {{ t("editor:explorer.files") }}
        </button>
        <button
          class="w-full text-left px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10 flex items-center gap-2"
          @click="ed.triggerSandboxImport('folder')"
        >
          <i class="ph ph-folder-open text-yellow-400"></i> {{ t("editor:explorer.folder") }}
        </button>
      </div>
    </TransitionMenu>
  </div>
</template>
