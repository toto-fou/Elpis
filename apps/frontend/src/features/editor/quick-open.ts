// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/quick-open.ts — "Open a file" palette (Ctrl+P): fuzzy search in the loaded tree, recent files first without input, keyboard navigation. */
import { log } from "../../platform/log";
import { computed, nextTick, ref, watch } from "vue";
import type { Ref } from "vue";

import { fuzzyMatch } from "../../utils/pure-utils";
import type { EditorSettings } from "./instances";
import type { TreeNode } from "./sandbox-schemas";

interface QuickOpenRefs {
  settings: Ref<EditorSettings>;
  sandboxFiles: Ref<TreeNode[]>;
  recentFiles: Ref<string[]>;
  treeComplete?: Ref<boolean>;
}

interface QuickOpenCallbacks {
  openFile(path: string, force: boolean): unknown;
  /** Files whose name holds the text, found by the server when the tree is not read whole. */
  searchNames?(text: string): Promise<string[]>;
}

/** Paths of the tree's files, in display order. */
export function filesOf(nodes: readonly TreeNode[] | null | undefined): string[] {
  const out: string[] = [];
  const walk = (list: readonly TreeNode[] | null | undefined): void => {
    for (const n of list || []) {
      if (n.type === "file") out.push(n.path);
      else if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/** 50 results at most: without input, the recent ones still present then the rest; otherwise sorted by score, base name favoured. */
export function rankQuickOpen(request: string, files: string[], recent: string[]): string[] {
  const q = (request || "").trim();
  if (!q) {
    const exists = new Set(files);
    const recentPresent = recent.filter((p) => exists.has(p)).slice(0, 15);
    const seen = new Set(recentPresent);
    return recentPresent.concat(files.filter((p) => !seen.has(p))).slice(0, 50);
  }
  const scored: Array<{ path: string; score: number }> = [];
  for (const p of files) {
    const base = p.split("/").pop() ?? p;
    const s = Math.max((fuzzyMatch(q, base)?.score ?? 0) * 1.5, fuzzyMatch(q, p)?.score ?? 0);
    if (s > 0) scored.push({ path: p, score: s });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 50).map((x) => x.path);
}

/** Recent files per account (30 at most), for Ctrl+P without input. */
export function createRecentFiles(user: Ref<{ id?: string | number } | null>) {
  const recentFiles = ref<string[]>([]);
  const key = (): string => "elpis.editor.recent." + String(user.value?.id || "anon");
  watch(
    () => user.value?.id,
    () => {
      try {
        const arr: unknown = JSON.parse(localStorage.getItem(key()) || "[]");
        recentFiles.value = Array.isArray(arr)
          ? arr.filter((x): x is string => typeof x === "string").slice(0, 30)
          : [];
      } catch {
        recentFiles.value = [];
      }
    },
    { immediate: true },
  );
  function _rememberRecent(path: string): void {
    if (!path || recentFiles.value[0] === path) return;
    const list = [path].concat(recentFiles.value.filter((p) => p !== path)).slice(0, 30);
    recentFiles.value = list;
    try {
      localStorage.setItem(key(), JSON.stringify(list));
    } catch (err) {
      log.debug("[editor] recent files not persisted:", err);
    }
  }
  return { recentFiles, _rememberRecent };
}

export function setupEditorQuickOpen(refs: QuickOpenRefs, r: QuickOpenCallbacks) {
  const { settings, sandboxFiles, recentFiles } = refs;
  const quickOpenVisible = ref(false);
  const quickOpenQuery = ref("");
  const quickOpenSelectedIdx = ref(0);
  const serverFiles = ref<string[]>([]);
  const quickOpenResults = computed(() =>
    rankQuickOpen(
      quickOpenQuery.value,
      [...new Set([...filesOf(sandboxFiles.value), ...serverFiles.value])],
      recentFiles.value,
    ),
  );
  const quickOpenRecent = computed(() => new Set(quickOpenQuery.value ? [] : recentFiles.value.slice(0, 15)));

  function openQuickOpen(): void {
    if (!settings.value.enable_editor) return;
    quickOpenVisible.value = true;
    quickOpenQuery.value = "";
    quickOpenSelectedIdx.value = 0;
    void nextTick(() => document.getElementById("elpis-quickopen-input")?.focus());
  }
  function closeQuickOpen(): void {
    quickOpenVisible.value = false;
  }
  function quickOpenSelect(path: string): void {
    closeQuickOpen();
    if (path) void r.openFile(path, false);
  }
  function quickOpenKeyDown(e: KeyboardEvent): void {
    const n = quickOpenResults.value.length;
    if (e.key === "Escape") {
      e.preventDefault();
      closeQuickOpen();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      quickOpenSelectedIdx.value = Math.min(quickOpenSelectedIdx.value + 1, n - 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      quickOpenSelectedIdx.value = Math.max(quickOpenSelectedIdx.value - 1, 0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const p = quickOpenResults.value[quickOpenSelectedIdx.value];
      if (p) quickOpenSelect(p);
    }
  }
  let searchSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  watch(quickOpenQuery, (q) => {
    quickOpenSelectedIdx.value = 0;
    clearTimeout(searchTimer);
    const seq = ++searchSeq;
    const name = q.trim().split("/").filter(Boolean).pop() ?? "";
    const search = r.searchNames;
    if (!name || refs.treeComplete?.value !== false || !search) {
      serverFiles.value = [];
      return;
    }
    searchTimer = setTimeout(() => {
      void search(name).then((found) => {
        if (seq === searchSeq) serverFiles.value = found;
      });
    }, 200);
  });

  // Ctrl+P in capture: seen before Monaco, which stops propagation of its own shortcuts.
  function onKey(e: KeyboardEvent): void {
    if (!settings.value?.enable_editor) return;
    if (!((e.ctrlKey || e.metaKey) && (e.key === "p" || e.key === "P")) || e.shiftKey) return;
    e.preventDefault();
    if (quickOpenVisible.value) closeQuickOpen();
    else openQuickOpen();
  }
  window.addEventListener("keydown", onKey, true);

  return {
    quickOpenVisible,
    quickOpenQuery,
    quickOpenSelectedIdx,
    quickOpenResults,
    quickOpenRecent,
    openQuickOpen,
    closeQuickOpen,
    quickOpenSelect,
    quickOpenKeyDown,
    disposeQuickOpen: () => window.removeEventListener("keydown", onKey, true),
  };
}
