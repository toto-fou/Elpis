<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/EditorExplorer.vue — editor explorer: header and actions, import (files, folder, progress), view choice, files (search, replace, tree), history and Git. -->
<script setup lang="ts">
import { computed, ref } from "vue";

import ExplorerToolbar from "./ExplorerToolbar.vue";
import TreeItem from "./TreeItem.vue";
import SessionHistory from "./SessionHistory.vue";
import FilesMenu from "./FilesMenu.vue";
import GitPanel from "./GitPanel.vue";
import { TREE_PAGE } from "../../features/editor/tree";
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";

const ed = useEditorDomain();
const rootShown = ref(TREE_PAGE);
// Computed once per change of the tree, not on each render (one per frame while the explorer is resized).
const rootRows = computed(() => ed.sandboxFiles.slice(0, rootShown.value));
const skinned = computed(() => ed.editorUi === "skin");
const changes = computed(() =>
  ed.gitStatus && ed.gitStatus.is_repo
    ? ed.gitStatus.modified.length + ed.gitStatus.untracked.length + ed.gitStatus.staged.length
    : 0,
);

const VIEWS = [
  { id: "files", label: "editor:explorer.files", icon: "ph-folder" },
  { id: "git", label: "editor:explorer.views.git", icon: "ph-git-branch" },
  { id: "history", label: "editor:explorer.views.history", icon: "ph-clock-counter-clockwise" },
] as const satisfies readonly { id: string; label: TextKey; icon: string }[];
const CASE_LABEL = "Aa";

/** Switches view with each view's loads. */
function goView(id: (typeof VIEWS)[number]["id"]): void {
  if (id === "git") {
    void ed.gitOpenTab();
    void ed.loadGitConnectors();
  } else if (id === "history") void ed.openHistoryPanel();
  else ed.explorerTab = "files";
}

/** Name of a view for the tooltip and screen readers, with the count of Git changes. */
function viewName(v: (typeof VIEWS)[number]): string {
  return v.id === "git" && changes.value
    ? t("editor:explorer.git_changes", { count: changes.value })
    : t(v.label);
}
</script>

<template>
  <div
    v-show="ed.showExplorer"
    class="bg-[#252526] border-r border-black/20 flex flex-col shrink-0 elpis-ed-explorateur"
    :style="{ width: ed.explorerWidth + 'px' }"
    :class="ed.explorerDragOver ? 'ring-2 ring-inset ring-blue-500/40' : ''"
    @contextmenu.prevent="ed.openContextMenu($event, 'explorer-bg', { path: '' })"
    @dragover.prevent="ed.onExplorerDragOver"
    @dragleave="ed.onExplorerDragLeave"
    @drop.prevent="ed.handleExplorerDrop($event)"
  >
    <ExplorerToolbar v-if="!skinned" />
    <input
      :ref="(el) => (ed.sandboxFileInput = el as HTMLInputElement | null)"
      type="file"
      class="hidden"
      multiple
      data-sandbox-import="files"
      @change="ed.handleSandboxImport"
    />
    <input
      :ref="(el) => (ed.sandboxFolderInput = el as HTMLInputElement | null)"
      type="file"
      class="hidden"
      webkitdirectory
      data-sandbox-import="folder"
      @change="ed.handleSandboxImport"
    />

    <div
      v-if="ed.uploadProgress.active"
      class="px-3 py-2 border-b border-white/5 bg-blue-500/5"
      data-upload-progress
    >
      <div class="flex items-center justify-between text-xs mb-1">
        <span class="font-semibold text-blue-400">
          <i class="ph ph-upload-simple"></i>
          {{
            ed.uploadProgress.phase === "prepare"
              ? t("editor:explorer.upload_preparing")
              : t("editor:explorer.upload_running")
          }}
        </span>
        <span class="flex items-center gap-1">
          <span v-if="ed.uploadProgress.phase !== 'prepare'" class="font-mono tabular-nums text-slate-300"
            >{{ ed.uploadProgress.pct || 0 }}%</span
          >
          <button
            type="button"
            :title="t('editor:explorer.upload_cancel')"
            :aria-label="t('editor:explorer.upload_cancel')"
            class="p-0.5 rounded text-slate-500 hover:text-white hover:bg-white/5"
            @click="ed.cancelSandboxUpload()"
          >
            <i class="ph ph-x text-sm"></i>
          </button>
        </span>
      </div>
      <div class="relative w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div
          v-if="ed.uploadProgress.phase === 'prepare'"
          class="absolute inset-y-0 left-0 w-1/3 rounded-full bg-blue-500/60 animate-pulse"
        ></div>
        <div
          v-else
          class="absolute inset-y-0 left-0 right-0 rounded-full bg-blue-500 transition-transform duration-150"
          :style="{
            transformOrigin: 'left',
            transform: 'scaleX(' + (ed.uploadProgress.pct || 0) / 100 + ')',
          }"
        ></div>
      </div>
      <div class="flex items-center justify-between text-[9px] text-slate-500 mt-1 font-mono">
        <span class="truncate flex-1 mr-2" :title="ed.uploadProgress.current_file">{{
          ed.uploadProgress.current_file || "..."
        }}</span>
        <span v-if="ed.uploadProgress.phase === 'prepare'" class="shrink-0 tabular-nums">{{
          ed.uploadProgress.total_files || 0
        }}</span>
        <span v-else class="shrink-0 tabular-nums"
          >{{ ed.uploadProgress.files_done || 0 }} / {{ ed.uploadProgress.total_files || 0 }}</span
        >
      </div>
    </div>

    <div
      v-if="!skinned"
      class="relative px-1.5 py-1 border-b border-white/5 shrink-0 flex items-center gap-1"
      @keydown.escape.stop="ed.showExplorerMenu = false"
    >
      <button
        aria-haspopup="menu"
        :aria-expanded="ed.showExplorerMenu ? 'true' : 'false'"
        class="flex-1 min-w-0 flex items-center gap-1.5 px-2 py-1 rounded hover:bg-white/5 transition text-left"
        @click.stop="ed.showExplorerMenu = !ed.showExplorerMenu"
      >
        <i
          class="ph text-xs shrink-0"
          :class="
            ed.explorerTab === 'git'
              ? 'ph-git-branch text-orange-400'
              : ed.explorerTab === 'history'
                ? 'ph-clock-counter-clockwise text-emerald-400'
                : 'ph-files text-blue-400'
          "
        ></i>
        <span class="text-xs font-semibold text-white truncate">{{
          ed.explorerTab === "git"
            ? t("editor:explorer.views.git")
            : ed.explorerTab === "history"
              ? t("editor:explorer.views.history")
              : t("editor:explorer.files")
        }}</span>
        <i class="ph ph-caret-down text-[8px] text-slate-500 shrink-0 ml-auto"></i>
      </button>
      <button
        v-if="
          ed.explorerTab !== 'git' &&
          ed.gitStatus &&
          ed.gitStatus.is_repo &&
          ed.gitStatus.modified.length + ed.gitStatus.untracked.length + ed.gitStatus.staged.length > 0
        "
        :title="
          t('editor:explorer.changes_title', {
            count: ed.gitStatus.modified.length + ed.gitStatus.untracked.length + ed.gitStatus.staged.length,
          })
        "
        class="bg-orange-500 hover:bg-orange-400 text-white text-[8px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center leading-none transition-colors shrink-0"
        @click="
          ed.gitOpenTab();
          ed.loadGitConnectors();
        "
      >
        {{ ed.gitStatus.modified.length + ed.gitStatus.untracked.length + ed.gitStatus.staged.length }}
      </button>
      <div v-if="ed.showExplorerMenu" class="fixed inset-0 z-40" @click="ed.showExplorerMenu = false"></div>
      <TransitionMenu>
        <div
          v-if="ed.showExplorerMenu"
          role="menu"
          :aria-label="t('editor:explorer.view_menu')"
          class="absolute left-1.5 right-1.5 top-full mt-1 bg-[#1e1e1e] border border-white/10 rounded-lg shadow-xl z-50 py-1"
        >
          <button
            role="menuitemradio"
            :aria-checked="ed.explorerTab === 'files' ? 'true' : 'false'"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.explorerTab === 'files' ? 'text-blue-400 bg-blue-500/10' : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showExplorerMenu = false;
              ed.explorerTab = 'files';
            "
          >
            <i class="ph ph-files text-xs"></i>
            <span class="flex-1">{{ t("editor:explorer.files") }}</span>
            <i v-if="ed.explorerTab === 'files'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            role="menuitemradio"
            :aria-checked="ed.explorerTab === 'git' ? 'true' : 'false'"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.explorerTab === 'git' ? 'text-blue-400 bg-blue-500/10' : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showExplorerMenu = false;
              ed.gitOpenTab();
              ed.loadGitConnectors();
            "
          >
            <i class="ph ph-git-branch text-xs text-orange-400"></i>
            <span class="flex-1">{{ t("editor:explorer.views.git") }}</span>
            <span
              v-if="
                ed.gitStatus &&
                ed.gitStatus.is_repo &&
                ed.gitStatus.modified.length + ed.gitStatus.untracked.length + ed.gitStatus.staged.length > 0
              "
              class="bg-orange-500 text-white text-[8px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center leading-none"
              >{{
                ed.gitStatus.modified.length + ed.gitStatus.untracked.length + ed.gitStatus.staged.length
              }}</span
            >
            <i v-else-if="ed.explorerTab === 'git'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            role="menuitemradio"
            :aria-checked="ed.explorerTab === 'history' ? 'true' : 'false'"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.explorerTab === 'history'
                ? 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showExplorerMenu = false;
              ed.openHistoryPanel();
            "
          >
            <i class="ph ph-clock-counter-clockwise text-xs text-emerald-400"></i>
            <span class="flex-1">{{ t("editor:explorer.views.history") }}</span>
            <i v-if="ed.explorerTab === 'history'" class="ph ph-check text-[10px]"></i>
          </button>
        </div>
      </TransitionMenu>
    </div>

    <div v-else class="elpis-ed-vues">
      <div class="elpis-ed-vues__groupe" role="group" :aria-label="t('editor:explorer.views_group')">
        <button
          v-for="v in VIEWS"
          :key="v.id"
          type="button"
          class="ed2-vue"
          :title="viewName(v)"
          :aria-label="viewName(v)"
          :aria-pressed="ed.explorerTab === v.id ? 'true' : 'false'"
          @click="goView(v.id)"
        >
          <i class="ph" :class="v.icon" aria-hidden="true"></i>
          <span v-if="v.id === 'git' && changes" class="ed2-compte" aria-hidden="true">{{ changes }}</span>
        </button>
      </div>
      <div v-if="ed.explorerTab === 'files'" class="elpis-ed-vues__actions">
        <button
          type="button"
          class="ed2-vue"
          :title="t('editor:explorer.new_file')"
          :aria-label="t('editor:explorer.new_file')"
          @click="ed.createFile()"
        >
          <i class="ph ph-file-plus" aria-hidden="true"></i>
        </button>
        <FilesMenu />
      </div>
    </div>

    <div v-show="ed.explorerTab === 'files'" class="flex flex-col flex-1 min-h-0">
      <div class="px-2 pb-2 border-b border-white/5 space-y-1.5 shrink-0 elpis-ed-recherche">
        <div class="relative">
          <i
            class="ph ph-magnifying-glass text-[10px] text-slate-500 absolute left-2 top-1/2 -translate-y-1/2"
          ></i>
          <input
            id="elpis-file-search-input"
            v-model="ed.sandboxSearch"
            :placeholder="t('editor:explorer.search_placeholder')"
            type="search"
            autocomplete="off"
            data-1p-ignore
            data-lpignore="true"
            class="w-full bg-[#3c3c3c] text-white pl-6 pr-6 py-1 text-xs rounded outline-none border border-transparent focus:border-blue-500 transition-colors"
          />
          <button
            v-if="ed.sandboxSearch"
            class="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white p-0.5 rounded hover:bg-white/10"
            @click="ed.sandboxSearch = ''"
          >
            <i class="ph ph-x text-[10px]"></i>
          </button>
        </div>

        <div
          v-if="ed.sandboxSearch && ed.sandboxSearch.trim() && ed.sandboxSearchMode === 'content'"
          class="flex items-center gap-1"
        >
          <button
            :aria-pressed="ed.searchCase ? 'true' : 'false'"
            :title="t('editor:explorer.match_case')"
            class="h-5 px-1.5 rounded text-[10px] font-mono font-bold border transition-colors"
            :class="
              ed.searchCase
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-white/10 text-slate-400 hover:text-white'
            "
            @click="ed.searchCase = !ed.searchCase"
          >
            {{ CASE_LABEL }}
          </button>
          <button
            :aria-pressed="ed.searchRegex ? 'true' : 'false'"
            :title="t('editor:explorer.regex')"
            class="h-5 px-1.5 rounded text-[10px] font-mono font-bold border transition-colors"
            :class="
              ed.searchRegex
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-white/10 text-slate-400 hover:text-white'
            "
            @click="ed.searchRegex = !ed.searchRegex"
          >
            .*
          </button>
          <input
            v-model="ed.searchGlob"
            :placeholder="t('editor:explorer.glob_placeholder')"
            :aria-label="t('editor:explorer.glob_label')"
            :title="t('editor:explorer.glob_title')"
            class="flex-1 min-w-0 h-5 bg-[#3c3c3c] text-white px-1.5 text-[10px] font-mono rounded outline-none border border-transparent focus:border-blue-500"
          />
          <button
            :aria-pressed="ed.showReplace ? 'true' : 'false'"
            :title="t('editor:explorer.replace_in_files')"
            class="h-5 w-5 flex items-center justify-center rounded border transition-colors"
            :class="
              ed.showReplace
                ? 'bg-blue-600 border-blue-600 text-white'
                : 'border-white/10 text-slate-400 hover:text-white'
            "
            @click="ed.showReplace = !ed.showReplace"
          >
            <i class="ph ph-swap text-[11px]"></i>
          </button>
        </div>
        <div
          v-if="
            ed.showReplace &&
            ed.sandboxSearch &&
            ed.sandboxSearch.trim() &&
            ed.sandboxSearchMode === 'content'
          "
          class="flex items-center gap-1"
        >
          <input
            v-model="ed.replaceText"
            :placeholder="t('editor:explorer.replace_placeholder')"
            :aria-label="t('editor:explorer.replace_label')"
            class="flex-1 min-w-0 bg-[#3c3c3c] text-white px-2 py-1 text-xs rounded outline-none border border-transparent focus:border-blue-500"
            @keydown.enter="ed.previewReplace()"
          />
          <button
            :disabled="ed.replaceBusy"
            :title="t('editor:explorer.replace_preview_title')"
            class="shrink-0 px-2 py-1 text-[10px] font-semibold rounded bg-white/10 text-slate-200 hover:bg-white/15 disabled:opacity-40"
            @click="ed.previewReplace()"
          >
            {{ t("editor:explorer.replace_preview") }}
          </button>
        </div>

        <div
          v-if="ed.sandboxSearch && ed.sandboxSearch.trim()"
          class="flex rounded overflow-hidden border border-white/10 text-[10px] font-semibold"
        >
          <button
            class="flex-1 py-0.5 transition-colors"
            :class="
              ed.sandboxSearchMode === 'content'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-white hover:bg-white/10'
            "
            @click="ed.sandboxSearchMode = 'content'"
          >
            <i class="ph ph-file-text mr-1"></i>{{ t("editor:explorer.search_content") }}
          </button>
          <button
            class="flex-1 py-0.5 transition-colors"
            :class="
              ed.sandboxSearchMode === 'name'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-white hover:bg-white/10'
            "
            @click="ed.sandboxSearchMode = 'name'"
          >
            <i class="ph ph-files mr-1"></i>{{ t("editor:explorer.search_name") }}
          </button>
        </div>
      </div>
      <div class="flex-1 overflow-y-auto overflow-x-auto custom-scrollbar">
        <template v-if="ed.sandboxSearch && ed.sandboxSearch.trim()">
          <div v-if="ed.isSearchingSandbox" class="px-3 py-3 text-center">
            <i class="ph ph-spinner-gap animate-spin text-slate-500 text-sm"></i>
          </div>
          <template v-else-if="ed.sandboxSearchMode === 'content' && ed.replacePreview">
            <div
              class="px-2 py-1.5 flex items-center gap-2 border-b border-white/5 text-[10px] text-slate-400"
            >
              <span class="flex-1">{{
                t("editor:explorer.replace_summary", {
                  occurrences: ed.replaceSelectedCount,
                  files: ed.replacePreview.files.filter((f) => f.on).length,
                })
              }}</span>
              <button class="text-slate-500 hover:text-white" @click="ed.replacePreview = null">
                {{ t("common:actions.cancel") }}
              </button>
              <button
                :disabled="ed.replaceBusy || !ed.replaceSelectedCount"
                class="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-40"
                @click="ed.applyReplace()"
              >
                {{ t("editor:explorer.replace") }}
              </button>
            </div>
            <div
              v-for="f in ed.replacePreview.files"
              :key="'rp:' + f.path"
              class="border-b border-white/[0.04]"
            >
              <label
                class="flex items-center gap-1.5 px-2 py-1 cursor-pointer"
                :title="f.dirty ? t('editor:explorer.replace_dirty_excluded') : f.path"
              >
                <input v-model="f.on" type="checkbox" :disabled="f.dirty" class="accent-blue-500" />
                <span
                  class="text-[10px] text-blue-400 font-mono truncate flex-1"
                  :class="f.dirty ? 'line-through opacity-60' : ''"
                  >{{ f.path }}</span
                >
                <span class="text-[9px] text-slate-500 font-mono shrink-0">{{ f.count }}</span>
              </label>
              <div
                v-for="smp in f.samples"
                :key="'rp:' + f.path + ':' + smp.line"
                class="pl-6 pr-2 pb-1 font-mono text-[10px] leading-relaxed"
              >
                <div class="truncate text-rose-300/80">
                  <span class="text-slate-600 mr-1">{{ smp.line }}</span>− {{ smp.before }}
                </div>
                <div class="truncate text-emerald-300/80">
                  <span class="text-slate-600 mr-1">{{ smp.line }}</span>+ {{ smp.after }}
                </div>
              </div>
            </div>
            <div
              v-if="ed.replacePreview.truncated"
              class="px-3 py-2 text-center text-amber-300/80 text-[10px]"
            >
              {{ t("editor:explorer.partial_filter") }}
            </div>
          </template>
          <template v-else-if="ed.sandboxSearchMode === 'content'">
            <div v-if="ed.searchError" class="px-3 py-3 text-center text-rose-300 text-[11px]">
              {{ ed.searchError }}
            </div>
            <div
              v-else-if="!ed.sandboxSearchResults.length"
              class="px-3 py-4 text-center text-slate-600 text-xs"
            >
              {{ t("editor:explorer.no_results") }}
            </div>
            <div
              v-for="grp in ed.searchResultGroups"
              :key="'sg:' + grp.path"
              class="border-b border-white/[0.04]"
            >
              <div class="flex items-center gap-1.5 px-2 pt-1.5 pb-0.5">
                <i class="ph ph-file-code text-slate-500 text-[10px] shrink-0"></i>
                <span class="text-[10px] text-blue-400 font-mono truncate flex-1" :title="grp.path">{{
                  grp.path
                }}</span>
                <span class="text-[9px] text-slate-500 font-mono shrink-0">{{ grp.items.length }}</span>
              </div>
              <div
                v-for="item in grp.items"
                :key="item.path + ':' + item.line + ':' + item.col"
                class="pl-6 pr-2 py-0.5 hover:bg-white/5 cursor-pointer transition-colors group flex gap-1.5"
                @click="ed.openFileAtLine(item.path, item.line, item.col)"
              >
                <span class="text-[9px] text-slate-600 font-mono shrink-0 w-7 text-right">{{
                  item.line
                }}</span>
                <span
                  class="text-[10px] text-slate-400 font-mono truncate leading-relaxed group-hover:text-slate-300"
                  >{{ item.pre }}<mark class="elpis-search-hit">{{ item.hit }}</mark
                  >{{ item.post }}</span
                >
              </div>
            </div>
            <div v-if="ed.searchTruncated" class="px-3 py-2 text-center text-slate-600 text-[10px]">
              {{ t("editor:explorer.partial_search") }}
            </div>
          </template>
          <template v-else>
            <div
              v-if="!ed.sandboxSearchResults.length && !ed.filteredFilesList.length"
              class="px-3 py-4 text-center text-slate-600 text-xs"
            >
              {{ t("editor:explorer.no_results") }}
            </div>
            <ul class="space-y-0.5 px-1 mt-1">
              <li
                v-for="item in ed.sandboxSearchResults.length
                  ? ed.sandboxSearchResults
                  : ed.filteredFilesList"
                :key="item.path"
                class="select-none"
              >
                <div
                  class="flex items-center gap-2 py-1 px-2 hover:bg-[rgba(255,255,255,0.08)] rounded-md cursor-pointer transition-colors"
                  @click="item.type !== 'folder' && ed.openFile(item.path)"
                >
                  <i
                    class="ph text-sm shrink-0"
                    :class="
                      item.type === 'folder' ? 'ph-folder text-blue-400' : 'ph-file-code text-slate-400'
                    "
                  ></i>
                  <span class="text-xs text-slate-300 truncate flex-1 font-mono tracking-tight">{{
                    item.name
                  }}</span>
                  <span
                    v-if="item.path !== item.name"
                    class="text-[9px] text-slate-600 truncate max-w-[90px] font-mono"
                    :title="item.path"
                    >{{ item.path }}</span
                  >
                </div>
              </li>
            </ul>
          </template>
        </template>

        <ul v-else role="tree" :aria-label="t('editor:explorer.tree')" class="space-y-0.5 px-1 mt-1">
          <TreeItem
            v-for="item in rootRows"
            :key="item.path"
            :item="item"
            @open-file="ed.openFile"
            @download="ed.downloadFile"
            @delete="ed.deleteFile"
            @rename="ed.renameItem"
            @context-menu="
              (e) => ed.openContextMenu(e.event, e.item.type === 'folder' ? 'folder' : 'file', e.item)
            "
            @move-item="(e) => ed.moveItem(e.oldPath, e.newParent)"
          ></TreeItem>
          <li v-if="ed.sandboxFiles.length > rootShown">
            <button
              type="button"
              class="px-1 text-[11px] text-slate-500 hover:text-slate-300"
              @click="rootShown += TREE_PAGE"
            >
              {{ t("editor:tree.show_more", { count: ed.sandboxFiles.length - rootShown }) }}
            </button>
          </li>
        </ul>

        <div
          v-if="ed.treeTruncated"
          class="mx-2 my-1.5 px-2 py-1.5 rounded bg-amber-500/10 border border-amber-500/25 flex items-start gap-1.5"
          :title="t('editor:explorer.truncated_title', { max: ed.treeTruncated.max })"
        >
          <i class="ph ph-warning text-amber-400 text-[11px] mt-px shrink-0"></i>
          <span class="text-[10px] text-amber-200/90 leading-snug">{{
            t("editor:explorer.truncated", { max: ed.treeTruncated.max })
          }}</span>
        </div>
        <div
          v-show="ed.explorerDragOver"
          class="mx-2 my-1.5 py-1.5 border border-dashed border-blue-400/40 rounded flex items-center justify-center gap-1 pointer-events-none"
        >
          <i class="ph ph-arrow-elbow-down-right text-blue-400/60 text-xs"></i>
          <span class="text-[10px] text-blue-400/60 font-medium">{{ t("editor:explorer.root_drop") }}</span>
        </div>
      </div>
    </div>

    <SessionHistory />
    <GitPanel />
  </div>
</template>
