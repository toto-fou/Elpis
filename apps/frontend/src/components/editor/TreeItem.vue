<!-- SPDX-License-Identifier: MIT -->
<!-- apps/frontend/src/components/editor/TreeItem.vue — recursive row of the file tree (and of the Git tree): selection, keyboard, drag-and-drop, Git badges; replaces the x-template `tree-item-template`. -->
<script setup lang="ts">
import { log } from "../../platform/log";
import { computed, nextTick, ref, watch } from "vue";

import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

import { getTree, dropOnFolder, DRAG_MIME, TREE_PAGE } from "../../features/editor/tree";
import { fileMeta } from "../../features/editor/file-meta";
import type { TreeNode } from "../../features/editor/sandbox-schemas";

export interface TreeMenu {
  event: MouseEvent | KeyboardEvent;
  item: TreeNode;
}

const props = defineProps<{ item: TreeNode }>();
const emit = defineEmits<{
  "open-file": [path: string];
  "context-menu": [payload: TreeMenu];
  download: [path: string];
  delete: [path: string];
  rename: [path: string];
  "move-item": [payload: { oldPath: string; newParent: string }];
}>();

const T = getTree();
const tree = T.state;
const rowRef = ref<HTMLElement | null>(null);
const dragOver = ref(false);
const isFolder = computed(() => props.item.type === "folder");
const isOpen = computed(() => isFolder.value && tree.open.has(props.item.path));
const isActive = computed(() => !isFolder.value && tree.active === props.item.path);
const isSelected = computed(() => tree.selected.size > 1 && tree.selected.has(props.item.path));
const gitCode = computed(() =>
  isFolder.value ? (tree.gitDirs.has(props.item.path) ? "•" : "") : tree.git[props.item.path] || "",
);
const meta = computed(() => fileMeta(props.item.name));
const GIT_TITLES: Readonly<Record<string, TextKey>> = {
  M: "editor:tree.git.modified",
  U: "editor:tree.git.untracked",
  A: "editor:tree.git.added",
  D: "editor:tree.git.deleted",
  C: "editor:tree.git.conflict",
  "•": "editor:tree.git.contains_changes",
};
const gitTitle = computed(() => {
  const key = GIT_TITLES[gitCode.value];
  return key ? t(key) : undefined;
});

watch(
  () => tree.revealSeq,
  () => {
    if (!tree.revealPath || tree.revealPath !== props.item.path) return;
    tree.revealPath = "";
    void nextTick(() => {
      try {
        rowRef.value?.scrollIntoView({ block: "nearest", inline: "nearest" });
      } catch (err) {
        log.debug("[editor] row scroll into view skipped:", err);
      }
    });
  },
  { immediate: true },
);
/** A folder's rows shown by pages: a folder of many thousand entries stays usable. */
const shown = ref(TREE_PAGE);
const children = computed(() => (props.item.children ?? []).slice(0, shown.value));

function visibleOrder(): string[] {
  const treeEl = rowRef.value?.closest('[role="tree"]');
  if (!treeEl) return [];
  return Array.from(
    treeEl.querySelectorAll<HTMLElement>('[role="treeitem"]'),
    (r) => r.dataset["path"] ?? "",
  );
}

/** Ctrl/Cmd + click: toggles in the selection; Shift + click: range; otherwise opens or folds. */
function handleClick(event?: MouseEvent | KeyboardEvent): void {
  if (event && (event.ctrlKey || event.metaKey)) {
    T.select(props.item.path, "toggle");
    return;
  }
  if (event?.shiftKey) {
    T.select(props.item.path, "range", visibleOrder());
    return;
  }
  T.select(props.item.path, "single");
  if (isFolder.value) T.setOpen(props.item.path, !isOpen.value);
  else emit("open-file", props.item.path);
}

/** Enter and Space: like a click; Shift+F10 and the Menu key: context menu; then delete, rename, navigation. */
function handleKeydown(event: KeyboardEvent): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    handleClick(event);
  } else if ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") {
    event.preventDefault();
    event.stopPropagation();
    handleRightClick(event);
  }
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "Delete") {
    event.preventDefault();
    emit("delete", props.item.path);
    return;
  }
  if (event.key === "F2") {
    event.preventDefault();
    emit("rename", props.item.path);
    return;
  }
  if (event.key === "Escape" && tree.selected.size > 1) {
    T.clearSelection();
    return;
  }
  if (T.navKey(event, rowRef.value, props.item)) event.preventDefault();
}

/** Right click outside the selection: it shrinks to the row aimed at. */
function handleRightClick(event: MouseEvent | KeyboardEvent): void {
  if (!tree.selected.has(props.item.path)) T.select(props.item.path, "single");
  emit("context-menu", { event, item: props.item });
}

function onDragStart(event: DragEvent): void {
  const dt = event.dataTransfer;
  if (!dt) return;
  dt.setData("text/plain", props.item.path);
  dt.setData(DRAG_MIME, JSON.stringify(T.targetsFor(props.item.path)));
  dt.effectAllowed = "move";
}

function onDragOver(event: DragEvent): void {
  if (!isFolder.value) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
  dragOver.value = true;
}

function onDragEnter(event: DragEvent): void {
  if (!isFolder.value) return;
  event.preventDefault();
  dragOver.value = true;
}

/** Drop on a folder: import of the OS files or internal move of the selection; the folder is unfolded. */
function onDrop(event: DragEvent): void {
  dragOver.value = false;
  if (!isFolder.value) return;
  event.preventDefault();
  event.stopPropagation();
  const dt = event.dataTransfer;
  if (!dt) return;
  const folder = props.item.path;
  const { imported, sources } = dropOnFolder(dt, folder, T.parentOf);
  for (const src of sources) emit("move-item", { oldPath: src, newParent: folder });
  if (imported || sources.length) T.setOpen(folder, true);
}
</script>

<template>
  <li class="select-none py-0.5" @contextmenu.stop>
    <div
      ref="rowRef"
      :data-path="item.path"
      class="elpis-ligne-arbre flex items-center gap-2 py-1 px-2 rounded-md cursor-pointer transition-colors group outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-blue-500"
      :class="
        dragOver
          ? 'bg-blue-500/20 outline outline-1 outline-dashed outline-blue-400'
          : isSelected
            ? 'bg-blue-500/25'
            : isActive
              ? 'bg-white/10 elpis-tree-active'
              : 'hover:bg-[rgba(255,255,255,0.05)]'
      "
      role="treeitem"
      tabindex="0"
      :aria-expanded="isFolder ? (isOpen ? 'true' : 'false') : undefined"
      :aria-selected="isSelected || isActive ? 'true' : 'false'"
      :aria-label="
        isFolder
          ? t('editor:tree.folder_label', { name: item.name })
          : t('editor:tree.file_label', { name: item.name })
      "
      draggable="true"
      @dragstart.stop="onDragStart"
      @dragover.prevent="onDragOver"
      @dragenter.prevent="onDragEnter"
      @dragleave="dragOver = false"
      @drop.prevent="onDrop"
      @click="handleClick"
      @contextmenu.prevent.stop="handleRightClick"
      @keydown="handleKeydown"
    >
      <span class="shrink-0 flex items-center justify-center w-5">
        <i
          v-if="isFolder"
          class="ph text-slate-400 text-sm transition-transform"
          :class="isOpen ? 'ph-folder-open text-blue-400' : 'ph-folder'"
        ></i>
        <i v-else class="ph text-sm" :class="[meta.icon, meta.color]"></i>
      </span>
      <span
        class="text-xs truncate flex-1 font-mono tracking-tight"
        :class="[
          isFolder ? 'font-medium text-slate-200' : isActive ? 'text-white' : 'text-slate-300',
          gitCode === 'M'
            ? 'elpis-git-m'
            : gitCode === 'U' || gitCode === 'A'
              ? 'elpis-git-u'
              : gitCode === 'C'
                ? 'elpis-git-c'
                : '',
        ]"
        >{{ item.name }}</span
      >
      <span
        v-if="gitCode"
        class="shrink-0 text-[10px] font-mono font-bold w-3 text-center"
        :class="
          gitCode === 'M'
            ? 'elpis-git-m'
            : gitCode === 'C'
              ? 'elpis-git-c'
              : gitCode === 'D'
                ? 'elpis-git-d'
                : 'elpis-git-u'
        "
        :title="gitTitle"
        >{{ gitCode }}</span
      >
    </div>
    <ul
      v-if="isFolder && isOpen"
      role="group"
      class="pl-3 border-l border-[rgba(255,255,255,0.05)] ml-2 mt-0.5 space-y-0.5 mb-1"
    >
      <TreeItem
        v-for="child in children"
        :key="child.path"
        :item="child"
        @open-file="(p) => emit('open-file', p)"
        @download="(p) => emit('download', p)"
        @delete="(p) => emit('delete', p)"
        @rename="(p) => emit('rename', p)"
        @context-menu="(c) => emit('context-menu', c)"
        @move-item="(c) => emit('move-item', c)"
      />
      <li v-if="(item.children?.length ?? 0) > shown">
        <button
          type="button"
          class="px-1 text-[11px] text-slate-500 hover:text-slate-300"
          @click="shown += TREE_PAGE"
        >
          {{ t("editor:tree.show_more", { count: (item.children?.length ?? 0) - shown }) }}
        </button>
      </li>
    </ul>
  </li>
</template>
