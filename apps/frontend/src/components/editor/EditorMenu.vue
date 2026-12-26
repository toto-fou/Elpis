<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/EditorMenu.vue — editor bar menu (diff, split view, previews, history, run, snapshots…): "+" in classic, grouped for the skin-linked editor; snapshots panel. -->
<script setup lang="ts">
import { computed } from "vue";

import ActionsMenu from "./ActionsMenu.vue";
import { useEditorDomain } from "../../features/editor/domain";
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import { snapshotName } from "../../utils/snapshot-name";
import TransitionMenu from "../common/TransitionMenu.vue";

const ed = useEditorDomain();
const skinned = computed(() => ed.editorUi === "skin");
const KEYS = { terminal: "Ctrl+`", save: "Ctrl+S", saveAll: "Ctrl+Alt+S", shortcuts: "Ctrl+/" } as const;
</script>

<template>
  <div class="relative h-full flex items-center" @keydown.escape.stop="ed.showEditorMore = false">
    <ActionsMenu v-if="skinned" />
    <template v-else>
      <button
        aria-haspopup="menu"
        :aria-expanded="ed.showEditorMore ? 'true' : 'false'"
        :title="t('editor:actions_menu.label')"
        class="text-slate-400 hover:text-white w-7 h-7 flex items-center justify-center rounded hover:bg-white/5"
        :class="
          ed.showEditorMore
            ? 'text-blue-400 bg-blue-500/10'
            : ed.snapshotBusy !== 'idle'
              ? ed.snapshotBusy === 'restore'
                ? 'text-amber-400 bg-amber-500/10'
                : 'text-blue-400 bg-blue-500/10'
              : ''
        "
        @click.stop="ed.showEditorMore = !ed.showEditorMore"
      >
        <i
          class="ph text-sm"
          :class="ed.snapshotBusy !== 'idle' ? 'ph-spinner-gap animate-spin' : 'ph-plus'"
        ></i>
      </button>
      <div v-if="ed.showEditorMore" class="fixed inset-0 z-40" @click="ed.showEditorMore = false"></div>
      <TransitionMenu>
        <div
          v-if="ed.showEditorMore"
          role="menu"
          :aria-label="t('editor:more_menu.label')"
          class="menu-ancre-droite absolute right-0 top-full mt-1 w-60 bg-[#1e1e1e] border border-white/10 rounded-lg shadow-xl z-50 py-1"
        >
          <button
            v-if="ed.editorMode === 'code' && (ed.isCurrentFileMd || ed.isCurrentFileSvg)"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.splitView && ed.splitMode === 'render'
                ? 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showEditorMore = false;
              ed.toggleSplitRender();
            "
          >
            <i class="ph ph-eye text-sm shrink-0"></i>
            <span class="flex-1">{{
              ed.isCurrentFileMd
                ? t("editor:actions_menu.preview_markdown")
                : t("editor:actions_menu.preview_svg")
            }}</span>
            <i v-if="ed.splitView && ed.splitMode === 'render'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            v-if="ed.editorMode === 'code' && ed.activeTabPath && ed.canRunActive()"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 text-slate-300 hover:bg-white/5"
            @click="ed.runActiveFile()"
          >
            <i class="ph ph-play text-sm shrink-0 text-emerald-400"></i>
            <span class="flex-1">{{ t("editor:code_menu.run_file") }}</span>
          </button>
          <button
            v-if="ed.editorMode === 'code'"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="ed.showTerminal ? 'text-blue-400 bg-blue-500/10' : 'text-slate-300 hover:bg-white/5'"
            @click="
              ed.showEditorMore = false;
              ed.toggleTerminal();
            "
          >
            <i class="ph ph-terminal-window text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:shortcuts.view.terminal") }}</span>
            <i v-if="ed.showTerminal" class="ph ph-check text-[10px]"></i>
            <kbd v-else class="text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
              KEYS.terminal
            }}</kbd>
          </button>
          <button
            v-if="ed.editorMode === 'code' && !ed.activeIsViewer"
            role="menuitem"
            :aria-pressed="ed.isDiffView && ed.diffBase === 'saved'"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.isDiffView && ed.diffBase === 'saved'
                ? 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showEditorMore = false;
              ed.toggleDiffMode('saved');
            "
          >
            <i class="ph ph-arrows-left-right text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:more_menu.diff_saved") }}</span>
            <i v-if="ed.isDiffView && ed.diffBase === 'saved'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            v-if="ed.editorMode === 'code' && !ed.activeIsViewer && ed.activeInRepo"
            role="menuitem"
            :aria-pressed="ed.isDiffView && ed.diffBase === 'head'"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.isDiffView && ed.diffBase === 'head'
                ? 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showEditorMore = false;
              ed.toggleDiffMode('head');
            "
          >
            <i class="ph ph-git-diff text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:more_menu.diff_head") }}</span>
            <i v-if="ed.isDiffView && ed.diffBase === 'head'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            v-if="ed.editorMode === 'code' && !ed.activeIsViewer && ed.activeTabPath"
            role="menuitem"
            :aria-pressed="ed.isDiffView && ed.diffBase === 'history'"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.isDiffView && ed.diffBase === 'history'
                ? 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="ed.toggleOriginalDiff()"
          >
            <i class="ph ph-flag text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:more_menu.diff_original") }}</span>
            <i v-if="ed.isDiffView && ed.diffBase === 'history'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 text-slate-300 hover:bg-white/5"
            @click="ed.openHistoryPanel()"
          >
            <i class="ph ph-clock-counter-clockwise text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:actions_menu.session_history") }}</span>
          </button>
          <button
            v-if="ed.editorMode === 'code' && !ed.activeIsViewer"
            role="menuitem"
            :disabled="ed.isTypingEffect"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 text-slate-300 hover:bg-white/5 disabled:opacity-40"
            @click="
              ed.showEditorMore = false;
              ed.saveEditorContent();
            "
          >
            <i class="ph ph-floppy-disk text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:more_menu.save") }}</span>
            <kbd class="text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
              KEYS.save
            }}</kbd>
          </button>
          <button
            v-if="ed.editorMode === 'code'"
            role="menuitem"
            :disabled="!ed.dirtyTabs.size"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 text-slate-300 hover:bg-white/5 disabled:opacity-40"
            @click="ed.saveAllTabs()"
          >
            <i class="ph ph-floppy-disk-back text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:shortcuts.editing.save_all") }}</span>
            <kbd class="text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
              KEYS.saveAll
            }}</kbd>
          </button>
          <button
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 text-slate-300 hover:bg-white/5"
            @click="
              ed.showEditorMore = false;
              ed.openShortcutsModal();
            "
          >
            <i class="ph ph-keyboard text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:shortcuts.title") }}</span>
            <kbd class="text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
              KEYS.shortcuts
            }}</kbd>
          </button>
          <button
            v-if="ed.editorMode === 'code'"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.snapshotBusy !== 'idle'
                ? ed.snapshotBusy === 'restore'
                  ? 'text-amber-400 bg-amber-500/10'
                  : 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showEditorMore = false;
              ed.toggleSnapshotPanel();
            "
          >
            <i
              class="ph text-sm shrink-0"
              :class="ed.snapshotBusy !== 'idle' ? 'ph-spinner-gap animate-spin' : 'ph-camera'"
            ></i>
            <span class="flex-1">{{
              ed.snapshotBusy === "create"
                ? t("editor:snapshots.creating", { value: ed.snapshotProgress.pct || 0 })
                : ed.snapshotBusy === "restore"
                  ? t("editor:snapshots.restoring", { value: ed.snapshotProgress.pct || 0 })
                  : t("editor:snapshots.title")
            }}</span>
          </button>
          <button
            v-if="ed.editorMode === 'code' && ed.activeTabPath && !ed.activeIsViewer"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.splitView && ed.splitMode === 'code'
                ? 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showEditorMore = false;
              ed.toggleSplit();
            "
          >
            <i class="ph ph-columns text-sm shrink-0"></i>
            <span class="flex-1">{{
              ed.splitView && ed.splitMode === "code"
                ? t("editor:more_menu.close_split")
                : t("editor:actions_menu.split")
            }}</span>
            <i v-if="ed.splitView && ed.splitMode === 'code'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            v-if="ed.editorMode === 'code' && ed.settings.enable_preview && !ed.activeIsViewer"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2"
            :class="
              ed.splitView && ed.splitMode === 'preview'
                ? 'text-blue-400 bg-blue-500/10'
                : 'text-slate-300 hover:bg-white/5'
            "
            @click="
              ed.showEditorMore = false;
              ed.toggleSplitPreview();
            "
          >
            <i class="ph ph-browsers text-sm shrink-0"></i>
            <span class="flex-1">{{
              ed.splitView && ed.splitMode === "preview"
                ? t("editor:more_menu.close_preview_beside")
                : t("editor:more_menu.preview_beside")
            }}</span>
            <i v-if="ed.splitView && ed.splitMode === 'preview'" class="ph ph-check text-[10px]"></i>
          </button>
          <button
            v-if="ed.editorStylesheet"
            role="menuitem"
            class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 text-slate-300 hover:bg-white/5"
            :title="t('editor:more_menu.skin_editor_title')"
            @click="
              ed.showEditorMore = false;
              ed.persistEditorUi('skin');
            "
          >
            <i class="ph ph-palette text-sm shrink-0"></i>
            <span class="flex-1">{{ t("editor:more_menu.skin_editor") }}</span>
          </button>
        </div>
      </TransitionMenu>
    </template>

    <div v-if="ed.showSnapshotPanel" class="fixed inset-0 z-30" @click="ed.showSnapshotPanel = false"></div>
    <TransitionMenu>
      <div
        v-if="ed.showSnapshotPanel"
        class="menu-ancre-droite absolute right-0 top-full mt-1 w-80 bg-[#252526] border border-white/10 rounded-xl shadow-2xl z-40 overflow-hidden elpis-ed-instantanes"
      >
        <div class="px-3 pt-3 pb-2 border-b border-white/5">
          <div class="flex items-center justify-between mb-1">
            <div class="text-xs font-semibold text-slate-400 flex items-center gap-1.5">
              <i class="ph ph-camera"></i> {{ t("editor:snapshots.title") }}
            </div>
            <span v-if="ed.snapshots && ed.snapshotsMax" class="text-[9px] text-slate-600 font-mono"
              >{{ ed.snapshots.length }}/{{ ed.snapshotsMax }}</span
            >
          </div>
          <p class="text-[10px] text-slate-500 leading-relaxed">
            {{ t("editor:snapshots.help") }}
          </p>
        </div>

        <div v-if="ed.restoreIncomplete" class="px-3 py-2 border-b border-white/5 bg-red-500/10">
          <div class="flex items-start gap-2">
            <i class="ph ph-warning-octagon text-red-400 text-sm mt-0.5 shrink-0"></i>
            <div class="flex-1 min-w-0">
              <div class="text-[11px] font-semibold text-red-300">
                {{ t("editor:snapshots.interrupted") }}
              </div>
              <p class="text-[10px] text-slate-400 leading-relaxed mt-0.5">
                {{
                  ed.restoreIncompleteWhen()
                    ? t("editor:snapshots.incomplete_when", { when: ed.restoreIncompleteWhen() })
                    : t("editor:snapshots.incomplete")
                }}
              </p>
              <button
                class="mt-1 text-[10px] text-slate-500 hover:text-slate-300 underline"
                @click="ed.dismissRestoreIncomplete()"
              >
                {{ t("editor:snapshots.dismiss") }}
              </button>
            </div>
          </div>
        </div>

        <div class="px-3 py-2 border-b border-white/5">
          <input
            v-model="ed.snapshotName"
            :disabled="ed.snapshotBusy !== 'idle'"
            :placeholder="t('editor:snapshots.name_placeholder')"
            maxlength="80"
            class="w-full bg-[#1e1e1e] text-slate-200 text-xs rounded-lg border border-white/10 px-3 py-1.5 focus:ring-1 focus:ring-blue-500 outline-none disabled:opacity-50"
            @keydown.enter="ed.createSnapshot()"
          />
          <div class="flex justify-end mt-1.5">
            <button
              :disabled="ed.snapshotBusy !== 'idle'"
              class="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-700 disabled:cursor-not-allowed text-white text-[10px] font-bold px-3 py-1 rounded-lg flex items-center gap-1"
              @click="ed.createSnapshot()"
            >
              <i class="ph ph-camera"></i> {{ t("editor:snapshots.create") }}
            </button>
          </div>
        </div>

        <div v-if="ed.snapshotBusy !== 'idle'" class="px-3 py-2 border-b border-white/5 bg-blue-500/5">
          <div class="flex items-center justify-between text-xs mb-1">
            <span
              class="font-semibold"
              :class="ed.snapshotBusy === 'restore' ? 'text-amber-400' : 'text-blue-400'"
            >
              <i
                class="ph"
                :class="ed.snapshotBusy === 'restore' ? 'ph-clock-counter-clockwise' : 'ph-camera'"
              ></i>
              {{
                ed.snapshotBusy === "restore"
                  ? ed.snapshotProgress.phase === "clearing"
                    ? t("editor:snapshots.clearing")
                    : t("editor:snapshots.restore_phase")
                  : t("editor:snapshots.create_phase")
              }}
            </span>
            <span class="font-mono tabular-nums text-slate-300">{{ ed.snapshotProgress.pct || 0 }}%</span>
          </div>
          <div class="relative w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              class="absolute inset-y-0 left-0 right-0 rounded-full transition-transform duration-150"
              :class="ed.snapshotBusy === 'restore' ? 'bg-amber-400' : 'bg-blue-500'"
              :style="{
                transformOrigin: 'left',
                transform: 'scaleX(' + (ed.snapshotProgress.pct || 0) / 100 + ')',
              }"
            ></div>
          </div>
          <div class="flex items-center justify-between text-[9px] text-slate-500 mt-1 font-mono">
            <span class="truncate flex-1 mr-2" :title="ed.snapshotProgress.current_file">{{
              ed.snapshotProgress.current_file || "..."
            }}</span>
            <span class="shrink-0 tabular-nums"
              >{{ ed.snapshotProgress.files_done || 0 }} / {{ ed.snapshotProgress.total_files || 0 }}</span
            >
          </div>
        </div>

        <div v-if="ed.snapshots && ed.snapshots.length" class="max-h-72 overflow-y-auto custom-scrollbar">
          <div
            v-for="s in ed.snapshots"
            :key="s.id"
            class="px-3 py-2 border-b border-white/5 group hover:bg-white/3"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="flex-1 min-w-0">
                <div class="text-xs text-slate-200 font-semibold truncate" :title="snapshotName(s)">
                  {{ snapshotName(s) }}
                </div>
                <div class="flex items-center gap-2 text-[9px] text-slate-500 font-mono mt-0.5">
                  <span><i class="ph ph-file"></i> {{ s.file_count }}</span>
                  <span
                    ><i class="ph ph-archive"></i>
                    {{
                      t("editor:snapshots.size_kb", { value: Math.round((s.archive_bytes || 0) / 1024) })
                    }}</span
                  >
                  <span class="truncate" :title="formatDateTime((s.ts || 0) * 1000)">{{
                    formatDateTime((s.ts || 0) * 1000)
                  }}</span>
                </div>
              </div>
              <div class="flex items-center gap-0.5 shrink-0">
                <button
                  :disabled="ed.snapshotBusy !== 'idle'"
                  class="w-6 h-6 flex items-center justify-center text-slate-400 hover:text-amber-400 hover:bg-amber-500/10 rounded disabled:opacity-30 disabled:cursor-not-allowed"
                  :title="t('editor:banners.restore')"
                  @click="ed.restoreSnapshot(s.id, snapshotName(s))"
                >
                  <i class="ph ph-clock-counter-clockwise text-xs"></i>
                </button>
                <button
                  :disabled="ed.snapshotBusy !== 'idle'"
                  class="w-6 h-6 flex items-center justify-center text-slate-600 hover:text-red-400 hover:bg-red-500/10 rounded opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity disabled:opacity-30 disabled:cursor-not-allowed"
                  :title="t('common:actions.delete')"
                  @click="ed.deleteSnapshot(s.id)"
                >
                  <i class="ph ph-trash text-xs"></i>
                </button>
              </div>
            </div>
          </div>
        </div>
        <div v-else class="px-3 py-4 text-center text-slate-600 text-xs">
          {{ t("editor:snapshots.none") }}
        </div>
      </div>
    </TransitionMenu>
  </div>
</template>
