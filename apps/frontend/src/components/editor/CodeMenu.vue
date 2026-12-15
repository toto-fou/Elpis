<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/CodeMenu.vue — code context menu: completion and AI actions, edit, navigation, chat. -->
<script setup lang="ts">
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import TransitionMenu from "../common/TransitionMenu.vue";

const ed = useEditorDomain();
const AI_ACTIONS = [
  { action: "explain", icon: "ph-question text-blue-400", label: "editor:code_menu.ai.explain" },
  { action: "comment", icon: "ph-chat-dots text-sky-400", label: "editor:code_menu.ai.comment" },
  { action: "refactor", icon: "ph-arrows-clockwise text-slate-400", label: "editor:code_menu.ai.refactor" },
  { action: "bugs", icon: "ph-bug text-red-400", label: "editor:code_menu.ai.bugs" },
  { action: "optimize", icon: "ph-lightning text-yellow-400", label: "editor:code_menu.ai.optimize" },
  { action: "docstring", icon: "ph-note-pencil text-green-400", label: "editor:code_menu.ai.docstring" },
  { action: "tests", icon: "ph-test-tube text-slate-400", label: "editor:code_menu.ai.tests" },
] as const satisfies readonly { action: string; icon: string; label: TextKey }[];
const KEYS = {
  complete: "Alt+\\",
  comment: "Ctrl+/",
  format: "⇧Alt+F",
  copy: "Ctrl+C",
  definition: "F12",
  references: "⇧F12",
  rename: "F2",
} as const;
</script>

<template>
  <div
    v-if="ed.editorCtxMenu.show"
    class="fixed inset-0 z-[499]"
    @mousedown.prevent
    @click="ed.closeEditorCtxMenu()"
    @contextmenu.prevent="ed.closeEditorCtxMenu()"
  ></div>

  <TransitionMenu>
    <div
      v-if="ed.editorCtxMenu.show"
      class="menu-ancre-gauche fixed z-[500] w-64 bg-[#1e1e1e] border border-white/[0.08] rounded-xl shadow-2xl overflow-hidden select-none elpis-ed-menu-code"
      :style="{ top: ed.editorCtxMenu.y + 'px', left: ed.editorCtxMenu.x + 'px' }"
      @mousedown.stop.prevent
      @click.stop
    >
      <div class="px-3 py-2 bg-[#252526] border-b border-white/[0.06] flex items-center gap-2">
        <i
          class="ph text-sm"
          :class="
            ed.editorCtxMenu.hasSelection ? 'ph-selection text-blue-400' : 'ph-cursor-text text-slate-500'
          "
        ></i>
        <span class="text-[11px] text-slate-400 font-medium truncate">
          {{
            ed.editorCtxMenu.hasSelection
              ? t("editor:code_menu.lines_selected", { count: ed.editorCtxMenu.lineCount })
              : t("editor:code_menu.cursor")
          }}
        </span>
      </div>

      <div class="py-1 border-b border-white/[0.06]">
        <p class="px-3 pt-1.5 pb-0.5 text-xs text-slate-500 font-semibold">
          {{ t("editor:code_menu.ai_actions") }}
        </p>
        <button
          :disabled="ed.fimLoading"
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40"
          @mousedown.stop.prevent="ed.editorCtxComplete()"
        >
          <i
            class="ph text-base"
            :class="ed.fimLoading ? 'ph-spinner-gap animate-spin text-slate-400' : 'ph-brain text-slate-400'"
          ></i>
          <span class="text-[13px] text-slate-200">{{
            ed.fimLoading ? t("editor:code_menu.in_progress") : t("editor:code_menu.complete_here")
          }}</span>
          <kbd class="ml-auto text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
            KEYS.complete
          }}</kbd>
        </button>
        <template v-if="ed.editorCtxMenu.hasSelection">
          <button
            v-for="x in AI_ACTIONS"
            :key="x.action"
            class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
            @mousedown.stop.prevent="ed.editorCtxRunAI(x.action)"
          >
            <i class="ph text-base shrink-0" :class="x.icon"></i>
            <span class="text-[13px] text-slate-300">{{ t(x.label) }}</span>
          </button>
        </template>
      </div>

      <div class="py-1 border-b border-white/[0.06]">
        <button
          v-if="ed.editorCtxMenu.hasSelection"
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.askChatAboutSelection()"
        >
          <i class="ph ph-chat-circle-text text-blue-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-200">{{ t("editor:code_menu.ask_chat") }}</span>
        </button>
        <button
          v-if="ed.canRunActive()"
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.runActiveFile()"
        >
          <i class="ph ph-play text-emerald-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-300">{{ t("editor:code_menu.run_file") }}</span>
        </button>
      </div>

      <div class="py-1 border-b border-white/[0.06]">
        <p class="px-3 pt-1.5 pb-0.5 text-xs text-slate-500 font-semibold">
          {{ t("editor:shortcuts.groups.editing") }}
        </p>
        <button
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.editorCtxToggleComment()"
        >
          <i class="ph ph-hash text-slate-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-300">{{ t("editor:code_menu.toggle_comment") }}</span>
          <kbd class="ml-auto text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
            KEYS.comment
          }}</kbd>
        </button>
        <button
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.editorCtxFormatDoc()"
        >
          <i class="ph ph-magic-wand text-slate-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-300">{{ t("editor:shortcuts.editing.format") }}</span>
          <kbd class="ml-auto text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
            KEYS.format
          }}</kbd>
        </button>
        <button
          v-if="ed.editorCtxMenu.hasSelection"
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.editorCtxCopy()"
        >
          <i class="ph ph-copy text-slate-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-300">{{ t("editor:code_menu.copy_selection") }}</span>
          <kbd class="ml-auto text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
            KEYS.copy
          }}</kbd>
        </button>
      </div>

      <div class="py-1">
        <p class="px-3 pt-1.5 pb-0.5 text-xs text-slate-500 font-semibold">
          {{ t("editor:shortcuts.groups.navigation") }}
        </p>
        <button
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.editorCtxGoToDef()"
        >
          <i class="ph ph-arrow-square-out text-slate-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-300">{{
            t("editor:shortcuts.navigation.go_to_definition")
          }}</span>
          <kbd class="ml-auto text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
            KEYS.definition
          }}</kbd>
        </button>
        <button
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.editorCtxFindRefs()"
        >
          <i class="ph ph-magnifying-glass text-slate-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-300">{{ t("editor:code_menu.find_references") }}</span>
          <kbd class="ml-auto text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
            KEYS.references
          }}</kbd>
        </button>
        <button
          class="w-full text-left px-3 py-1.5 flex items-center gap-2.5 hover:bg-white/[0.06] transition-colors cursor-pointer"
          @mousedown.stop.prevent="ed.editorCtxRename()"
        >
          <i class="ph ph-pencil-simple text-slate-400 text-base shrink-0"></i>
          <span class="text-[13px] text-slate-300">{{ t("editor:code_menu.rename_symbol") }}</span>
          <kbd class="ml-auto text-[9px] bg-white/[0.07] px-1.5 py-0.5 rounded font-mono text-slate-500">{{
            KEYS.rename
          }}</kbd>
        </button>
      </div>
    </div>
  </TransitionMenu>
</template>
