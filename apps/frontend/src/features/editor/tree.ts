// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/tree.ts — shared file tree state (folders opened, remembered per account; multiple selection; active file; Git badges; "Locate"), keyboard navigation and paths of an internal drag-and-drop. */
import { log } from "../../platform/log";
import { reactive } from "vue";

import { markDropHandled } from "../../utils/drop";
import { getImporter } from "./importer";
import type { TreeNode } from "./sandbox-schemas";

interface TreeState {
  open: Set<string>;
  selected: Set<string>;
  anchor: string;
  active: string;
  git: Record<string, string>;
  gitDirs: Set<string>;
  revealPath: string;
  revealSeq: number;
}

type ModeSelection = "single" | "toggle" | "range";

interface ElementNavigable {
  path: string;
  type: string;
}

interface SharedTree {
  readonly state: TreeState;
  setUser(id: string | number | null): void;
  isOpen(p: string): boolean;
  setOpen(p: string, v: boolean): void;
  collapseAll(): void;
  reveal(path: string, opts?: { folder?: boolean }): void;
  setActive(p: string | null): void;
  select(path: string, mode: ModeSelection | string, order?: string[]): void;
  clearSelection(): void;
  targetsFor(path: string): string[];
  setGit(map: Record<string, string> | null | undefined): void;
  navKey(e: KeyboardEvent, rowEl: HTMLElement | null, item: ElementNavigable): boolean;
  parentOf(p: string): string;
}

/** Rows of one folder shown at a time; "Show more" adds as many. */
export const TREE_PAGE = 2000;

/** MIME type of the internal drag-and-drop: a file drop from the OS never carries it. */
export const DRAG_MIME = "application/x-elpis-paths";

function parentPath(p: string): string {
  const s = String(p || "");
  const i = s.lastIndexOf("/");
  return i > 0 ? s.slice(0, i) : "";
}

export function ancestors(p: string): string[] {
  const out: string[] = [];
  let cur = parentPath(p);
  while (cur) {
    out.unshift(cur);
    cur = parentPath(cur);
  }
  return out;
}

/** Shared tree; `storage` replaceable (tests). The reactive state is created on first read. */
export function createTree(
  storage: () => Storage | null = () => globalThis.localStorage ?? null,
): SharedTree {
  let st: TreeState | null = null;
  let uid: string | number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const S = (): TreeState =>
    (st ??= reactive({
      open: new Set<string>(),
      selected: new Set<string>(),
      anchor: "",
      active: "",
      git: {},
      gitDirs: new Set<string>(),
      revealPath: "",
      revealSeq: 0,
    }) as TreeState);
  const key = (): string => "elpis.tree.open." + String(uid || "anon");
  function persist(): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        storage()?.setItem(key(), JSON.stringify(Array.from(S().open).slice(0, 5000)));
      } catch (err) {
        log.debug("[editor] expanded folders not persisted:", err);
      }
    }, 250);
  }
  function setUser(id: string | number | null): void {
    if (id === uid) return;
    uid = id;
    let arr: unknown;
    try {
      arr = JSON.parse(storage()?.getItem(key()) || "[]");
    } catch {
      arr = [];
    }
    S().open = new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : []);
    S().selected = new Set();
    S().anchor = "";
  }
  const isOpen = (p: string): boolean => S().open.has(p);
  function setOpen(p: string, v: boolean): void {
    const o = S().open;
    if (!!v === o.has(p)) return;
    if (v) o.add(p);
    else o.delete(p);
    persist();
  }
  function collapseAll(): void {
    if (!S().open.size) return;
    S().open.clear();
    persist();
  }
  /** Opens the ancestors of `path` (and `path` itself if `includeSelf`). */
  function openAncestors(path: string, includeSelf?: boolean): void {
    const o = S().open;
    let change = false;
    const list = ancestors(path);
    if (includeSelf && path) list.push(path);
    for (const a of list) {
      if (!o.has(a)) {
        o.add(a);
        change = true;
      }
    }
    if (change) persist();
  }
  function reveal(path: string, opts?: { folder?: boolean }): void {
    if (!path) return;
    openAncestors(path, !!opts?.folder);
    S().revealPath = path;
    S().revealSeq++;
  }
  function setActive(p: string | null): void {
    S().active = p || "";
  }
  /** Selection: 'single', 'toggle' or 'range' (`order` = visible paths in display order). */
  function select(path: string, mode: ModeSelection | string, order?: string[]): void {
    const s = S();
    if (mode === "toggle") {
      const n = new Set(s.selected);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      s.selected = n;
      s.anchor = path;
      return;
    }
    if (mode === "range" && s.anchor && Array.isArray(order)) {
      const a = order.indexOf(s.anchor);
      const b = order.indexOf(path);
      if (a >= 0 && b >= 0) {
        s.selected = new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1));
        return;
      }
    }
    s.selected = new Set([path]);
    s.anchor = path;
  }
  function clearSelection(): void {
    S().selected = new Set();
    S().anchor = "";
  }
  /** Targets of an action launched from `path`: the selection if it contains it, descendants of a selected folder removed. */
  function targetsFor(path: string): string[] {
    const sel = S().selected;
    if (!path || sel.size < 2 || !sel.has(path)) return path ? [path] : [];
    const all = Array.from(sel);
    return all.filter((p) => !all.some((q) => q !== p && p.indexOf(q + "/") === 0));
  }
  function setGit(map: Record<string, string> | null | undefined): void {
    const m = map || {};
    const folders = new Set<string>();
    for (const p of Object.keys(m)) for (const a of ancestors(p)) folders.add(a);
    S().git = m;
    S().gitDirs = folders;
  }
  /** Keyboard navigation (APG "tree" pattern) over rendered rows, whose DOM order is the visible order. */
  function navKey(e: KeyboardEvent, rowEl: HTMLElement | null, item: ElementNavigable): boolean {
    const tree = rowEl?.closest('[role="tree"]');
    if (!rowEl || !tree) return false;
    const rows = Array.from(tree.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    const i = rows.indexOf(rowEl);
    const folder = item.type === "folder";
    const focusAt = (j: number): boolean => {
      const r = rows[j];
      if (!r) return false;
      r.focus();
      return true;
    };
    switch (e.key) {
      case "ArrowDown":
        return focusAt(i + 1);
      case "ArrowUp":
        return focusAt(i - 1);
      case "Home":
        return focusAt(0);
      case "End":
        return focusAt(rows.length - 1);
      case "ArrowRight":
        if (!folder) return false;
        if (!isOpen(item.path)) {
          setOpen(item.path, true);
          return true;
        }
        if ((rows[i + 1]?.dataset["path"] || "").indexOf(item.path + "/") === 0) return focusAt(i + 1);
        return true;
      case "ArrowLeft": {
        if (folder && isOpen(item.path)) {
          setOpen(item.path, false);
          return true;
        }
        const parent = parentPath(item.path);
        if (!parent) return true;
        rows.find((r) => r.dataset["path"] === parent)?.focus();
        return true;
      }
    }
    return false;
  }
  return {
    get state() {
      return S();
    },
    setUser,
    isOpen,
    setOpen,
    collapseAll,
    reveal,
    setActive,
    select,
    clearSelection,
    targetsFor,
    setGit,
    navKey,
    parentOf: parentPath,
  };
}

/** Paths of an internal drag-and-drop (several if the selection is), else the raw text. */
export function draggedPaths(dt: DataTransfer | null | undefined): string[] {
  try {
    const raw = dt?.getData(DRAG_MIME);
    if (raw) {
      const list: unknown = JSON.parse(raw);
      if (Array.isArray(list) && list.length)
        return list.filter((p): p is string => typeof p === "string" && !!p);
    }
  } catch (err) {
    log.debug("[editor] drag payload unreadable:", err instanceof Error ? err.name : "error");
  }
  const one = dt?.getData("text/plain");
  return one ? [one] : [];
}

/** Files and folders dropped by the system, read at once: the `DataTransfer` is emptied when the handler returns. */
export function droppedEntries(dt: DataTransfer): FileSystemEntry[] {
  if (!dt.items?.length || typeof DataTransferItem === "undefined") return [];
  return [...dt.items].flatMap((it) => (it.kind === "file" && it.webkitGetAsEntry?.()) || []);
}

/** Drop on a folder: import if the OS dropped folders or files, else internal paths to move (target folder, its ancestors and its direct content set aside). */
export function dropOnFolder(
  dt: DataTransfer,
  folder: string,
  parentOf: (p: string) => string,
): { imported: boolean; sources: string[] } {
  const entries = droppedEntries(dt);
  const importer = getImporter();
  if (entries.length && importer) {
    markDropHandled();
    void importer.entries(entries, folder);
    return { imported: true, sources: [] };
  }
  if (dt.files?.length) {
    markDropHandled();
    if (importer) void importer.files(dt.files, folder);
    return { imported: true, sources: [] };
  }
  const sources = draggedPaths(dt).filter(
    (src) => src && src !== folder && folder.indexOf(src + "/") !== 0 && parentOf(src) !== folder,
  );
  if (sources.length) markDropHandled();
  return { imported: false, sources };
}

/** Received tree where each unchanged node (name, type, size, children) keeps the object of the previous one: Vue skips its rows; same array if nothing changed. */
export function shareTree(previous: readonly TreeNode[], fresh: TreeNode[]): TreeNode[] {
  const byPath = new Map(previous.map((n) => [n.path, n]));
  let same = previous.length === fresh.length;
  const out = fresh.map((n, i) => {
    const a = byPath.get(n.path);
    let r = n;
    if (a) {
      const kids = a.children && n.children ? shareTree(a.children, n.children) : n.children;
      if (a.name === n.name && a.type === n.type && a.size === n.size && kids === a.children) r = a;
      else if (kids !== n.children) r = { ...n, children: kids };
    }
    if (r !== previous[i]) same = false;
    return r;
  });
  return same ? (previous as TreeNode[]) : out;
}

let shared: SharedTree | null = null;

/** The page's tree (singleton). */
export function getTree(): SharedTree {
  return (shared ??= createTree());
}
