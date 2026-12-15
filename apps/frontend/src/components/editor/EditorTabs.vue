<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/EditorTabs.vue — editor tab bar: tabs (keyboard, drag-and-drop, menu), "+X" badge for tabs out of view and its list; owns the bar's size observer. -->
<script setup lang="ts">
import { log } from "../../platform/log";
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";

import { moveTab, labelParts } from "../../features/editor/tabs";
import { t } from "../../platform/i18n";
import type { FileMeta, EditorTab } from "../../features/editor/tabs";
import TransitionMenu from "../common/TransitionMenu.vue";

const props = defineProps<{
  visible: boolean;
  tabs: EditorTab[];
  active: string | null;
  dirty: ReadonlySet<string>;
  rightTab: string | null;
  hints: Readonly<Record<string, string>>;
  hiddenCount: number;
  overflowOpen: boolean;
  fileMeta: (name: string) => FileMeta;
}>();
const emit = defineEmits<{
  activate: [path: string];
  switchTo: [path: string];
  close: [path: string, e: Event];
  menu: [e: Event & { clientX: number; clientY: number }, path: string];
  reorder: [tabs: EditorTab[]];
  pick: [path: string];
  "update:hiddenCount": [n: number];
  "update:overflowOpen": [open: boolean];
}>();

const bar = useTemplateRef<HTMLDivElement>("bar");
const dropTarget = ref("");
let source: string | null = null;
let observer: ResizeObserver | null = null;

/** Counts the tabs fully outside the visible window of the bar. */
function measure(): void {
  const el = bar.value;
  if (!el || el.clientWidth === 0) {
    if (props.hiddenCount !== 0) emit("update:hiddenCount", 0);
    return;
  }
  const box = el.getBoundingClientRect();
  let n = 0;
  for (const child of el.children) {
    if (child.getAttribute("role") !== "tab") continue;
    const r = child.getBoundingClientRect();
    if (r.right <= box.left + 1 || r.left >= box.right - 1) n++;
  }
  if (n !== props.hiddenCount) emit("update:hiddenCount", n);
}

/** Brings a tab into view by horizontal scrolling only (no scrollIntoView, which also moves the ancestors). */
function scrollToView(path: string | null): void {
  const el = bar.value;
  if (!el || !path || el.clientWidth === 0) return;
  let tabEl: Element | null;
  try {
    tabEl = el.querySelector(
      `[data-path="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(path) : path}"]`,
    );
  } catch (err) {
    log.debug("[editor] tab lookup failed:", err);
    return;
  }
  if (!tabEl) return;
  const r = tabEl.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  if (r.left < b.left) el.scrollLeft += r.left - b.left;
  else if (r.right > b.right) el.scrollLeft += Math.min(r.right - b.right, r.left - b.left);
}

function cycle(dir: 1 | -1): void {
  const list = props.tabs;
  if (!list.length) return;
  const i = list.findIndex((x) => x.path === props.active);
  const next = list[(i + dir + list.length) % list.length];
  if (next) emit("switchTo", next.path);
}

function neighbor(e: KeyboardEvent, dir: 1 | -1): void {
  const current = e.currentTarget as HTMLElement;
  const v = dir === 1 ? current.nextElementSibling : current.previousElementSibling;
  if (!(v instanceof HTMLElement) || v.getAttribute("role") !== "tab") return;
  v.focus();
  emit("switchTo", v.dataset["path"] ?? "");
}

function menuFromKey(e: KeyboardEvent, path: string): void {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  emit("menu", Object.assign(e, { clientX: r.left, clientY: r.bottom }), path);
}

function startDrag(e: DragEvent, path: string): void {
  source = path;
  try {
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-elpis-tab", path);
    }
  } catch (err) {
    log.debug("[editor] tab drag data unavailable:", err);
  }
}
function hoverDrag(e: DragEvent, path: string): void {
  if (!source) return;
  e.preventDefault();
  dropTarget.value = path;
}
function endDrag(): void {
  source = null;
  dropTarget.value = "";
}
function dropTab(path: string): void {
  const src = source;
  endDrag();
  const list = src ? moveTab(props.tabs, src, path) : null;
  if (list) emit("reorder", list);
}

function folderOf(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

onMounted(() => {
  if (bar.value && typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(() => measure());
    observer.observe(bar.value);
  }
  measure();
});
onBeforeUnmount(() => {
  observer?.disconnect();
  observer = null;
});

defineExpose({ measure, scrollToTab: scrollToView });
</script>

<template>
  <div
    v-show="props.visible"
    ref="bar"
    role="tablist"
    :aria-label="t('editor:tabs.list')"
    class="flex-1 flex overflow-x-auto custom-scrollbar no-scrollbar items-end h-full px-1"
    @scroll.passive="measure"
    @keydown.ctrl.page-down.prevent="cycle(1)"
    @keydown.ctrl.page-up.prevent="cycle(-1)"
  >
    <div
      v-for="tab in props.tabs"
      :key="tab.path"
      role="tab"
      :aria-selected="props.active === tab.path ? 'true' : 'false'"
      :tabindex="props.active === tab.path ? 0 : -1"
      :data-path="tab.path"
      draggable="true"
      class="elpis-editor-tab group flex items-center px-3 py-1 cursor-pointer select-none text-[12px] transition-colors border-r border-white/5 h-full outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-blue-500"
      :class="[
        props.active === tab.path
          ? 'bg-[#1e1e1e] text-white border-t-2 border-t-blue-500'
          : 'text-slate-500 hover:bg-white/5',
        props.rightTab === tab.path ? 'border-b-2 border-b-blue-500' : '',
        dropTarget === tab.path ? 'elpis-tab-drop' : '',
        tab.pinned ? 'is-pinned' : '',
      ]"
      :title="tab.pinned ? t('editor:tabs.pinned_title', { path: tab.path }) : tab.path"
      @dragstart="startDrag($event, tab.path)"
      @dragover="hoverDrag($event, tab.path)"
      @drop.prevent="dropTab(tab.path)"
      @dragend="endDrag"
      @click="emit('activate', tab.path)"
      @contextmenu="emit('menu', $event, tab.path)"
      @mouseup.middle.prevent="emit('close', tab.path, $event)"
      @keydown.enter.prevent="emit('switchTo', tab.path)"
      @keydown.space.prevent="emit('switchTo', tab.path)"
      @keydown.right.prevent="neighbor($event, 1)"
      @keydown.left.prevent="neighbor($event, -1)"
      @keydown.delete.prevent="emit('close', tab.path, $event)"
      @keydown.f10.shift.prevent="menuFromKey($event, tab.path)"
      @keydown.context-menu.prevent="menuFromKey($event, tab.path)"
    >
      <i v-if="props.rightTab === tab.path" class="ph ph-columns text-blue-400 text-[10px] mr-1 shrink-0"></i>
      <i
        v-if="tab.pinned"
        class="ph ph-push-pin-simple text-slate-400 text-[10px] mr-1 shrink-0"
        :aria-label="t('editor:tabs.pinned')"
      ></i>
      <i
        class="ph text-[12px] mr-1.5 shrink-0"
        :class="[props.fileMeta(tab.name).icon, props.fileMeta(tab.name).color]"
      ></i>
      <span class="elpis-editor-tab-label"
        ><span class="elpis-editor-tab-head">{{ labelParts(tab.name).head }}</span
        ><span class="elpis-editor-tab-tail">{{ labelParts(tab.name).tail }}</span
        ><span
          v-if="props.hints[tab.path]"
          class="elpis-editor-tab-hint text-[10px] text-slate-500 font-mono"
          >{{ props.hints[tab.path] }}</span
        ></span
      >
      <span
        v-if="props.dirty.has(tab.path)"
        :title="t('editor:tabs.unsaved')"
        class="block w-2 h-2 rounded-full bg-amber-400 m-1 shrink-0 group-hover:hidden group-focus-within:hidden"
      ></span>
      <button
        tabindex="-1"
        :aria-label="t('editor:tabs.close', { name: tab.name })"
        class="focus-visible:ring-1 focus-visible:ring-blue-500 hover:bg-white/20 rounded p-0.5"
        :class="
          props.dirty.has(tab.path)
            ? 'hidden group-hover:block group-focus-within:block'
            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
        "
        @click.stop="emit('close', tab.path, $event)"
      >
        <i class="ph ph-x text-[10px]"></i>
      </button>
    </div>
  </div>
  <div
    v-show="props.visible && props.hiddenCount > 0"
    class="relative shrink-0 h-full flex items-center px-1 border-l border-white/5"
  >
    <button
      :title="t('editor:tabs.hidden_title', { count: props.hiddenCount })"
      :aria-expanded="props.overflowOpen ? 'true' : 'false'"
      aria-haspopup="menu"
      class="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-white/10 text-slate-300 hover:bg-white/20 hover:text-white transition-colors"
      @click="emit('update:overflowOpen', !props.overflowOpen)"
      v-text="'+' + props.hiddenCount"
    ></button>
    <div
      v-if="props.overflowOpen"
      class="fixed inset-0 z-40"
      @click="emit('update:overflowOpen', false)"
    ></div>
    <TransitionMenu>
      <div
        v-if="props.overflowOpen"
        role="menu"
        :aria-label="t('editor:tabs.all')"
        class="menu-ancre-droite absolute right-0 top-full mt-1 z-50 w-64 max-h-72 overflow-y-auto custom-scrollbar bg-[#252526] border border-white/10 rounded-lg shadow-2xl py-1"
      >
        <button
          v-for="tab in props.tabs"
          :key="'ovf-' + tab.path"
          role="menuitem"
          class="w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 transition-colors"
          :class="props.active === tab.path ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5'"
          :title="tab.path"
          @click="emit('pick', tab.path)"
        >
          <span
            class="w-1.5 h-1.5 rounded-full shrink-0"
            :class="props.dirty.has(tab.path) ? 'bg-amber-400' : 'bg-transparent'"
            :title="props.dirty.has(tab.path) ? t('editor:tabs.unsaved') : ''"
          ></span>
          <span class="truncate flex-1">{{ tab.name }}</span>
          <span class="text-[10px] text-slate-500 font-mono truncate max-w-[80px]">{{
            folderOf(tab.path)
          }}</span>
        </button>
      </div>
    </TransitionMenu>
  </div>
</template>
