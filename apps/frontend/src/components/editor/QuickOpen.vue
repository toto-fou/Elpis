<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/QuickOpen.vue — quick open palette (Ctrl+P) over the whole window: input, results, recent files. -->
<script setup lang="ts">
import { useEditorDomain } from "../../features/editor/domain";
import { t } from "../../platform/i18n";

const ed = useEditorDomain();
const ESC = "Esc";
const NAV_KEYS = "↑↓";
</script>

<template>
  <Teleport to="body">
    <div v-if="ed.quickOpenVisible" class="fixed inset-0 z-[1000] flex items-start justify-center pt-24 px-4">
      <div
        class="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"
        data-quickopen-backdrop
        @click="ed.closeQuickOpen"
      ></div>
      <div
        class="relative w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
      >
        <div class="flex items-center gap-2 px-4 py-3 border-b border-slate-200">
          <i class="ph ph-magnifying-glass text-slate-400"></i>
          <input
            id="elpis-quickopen-input"
            v-model="ed.quickOpenQuery"
            type="text"
            :placeholder="t('editor:quick_open.placeholder')"
            class="flex-1 bg-transparent text-sm text-slate-800 placeholder-slate-400 outline-none"
            autocomplete="off"
            @keydown="ed.quickOpenKeyDown"
          />
          <kbd
            class="text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200"
            >{{ ESC }}</kbd
          >
        </div>
        <div class="max-h-80 overflow-y-auto custom-scrollbar">
          <div v-if="ed.quickOpenResults.length === 0" class="px-4 py-6 text-center text-xs text-slate-400">
            <i class="ph ph-file-x text-2xl block mb-1"></i>
            {{ t("editor:quick_open.no_match") }}
          </div>
          <div
            v-for="(p, i) in ed.quickOpenResults"
            :key="p"
            class="flex items-center gap-2 px-4 py-1.5 cursor-pointer text-xs transition-colors"
            :class="
              i === ed.quickOpenSelectedIdx ? 'bg-blue-50 text-blue-700' : 'hover:bg-slate-50 text-slate-700'
            "
            @click="ed.quickOpenSelect(p)"
            @mouseenter="ed.quickOpenSelectedIdx = i"
          >
            <i class="ph ph-file text-slate-400 shrink-0"></i>
            <span class="font-medium truncate">{{ p.split("/").pop() }}</span>
            <span v-if="p.includes('/')" class="text-slate-400 truncate flex-1 ml-2">{{
              p.substring(0, p.lastIndexOf("/"))
            }}</span>
            <span v-else class="flex-1"></span>
            <span v-if="ed.quickOpenRecent.has(p)" class="shrink-0 text-[10px] text-slate-400">{{
              t("editor:quick_open.recent")
            }}</span>
          </div>
        </div>
        <div
          class="flex items-center justify-between px-4 py-2 border-t border-slate-200 text-[10px] text-slate-400 bg-slate-50"
        >
          <span
            ><kbd class="bg-white px-1.5 py-0.5 rounded border border-slate-200">{{ NAV_KEYS }}</kbd>
            {{ t("editor:quick_open.navigate") }} <span aria-hidden="true">•</span>
            <kbd class="bg-white px-1.5 py-0.5 rounded border border-slate-200">{{
              t("editor:quick_open.enter_key")
            }}</kbd>
            {{ t("editor:quick_open.open") }}</span
          >
          <span>{{ t("editor:quick_open.results", { count: ed.quickOpenResults.length }) }}</span>
        </div>
      </div>
    </div>
  </Teleport>
</template>
