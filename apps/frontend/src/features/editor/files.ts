// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/files.ts — sandbox file operations for the editor explorer: tree, quota, CRUD, search, replace, import, snapshots. */
import { formatDateTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, ref, watch } from "vue";
import type { Ref } from "vue";

import { readNdjson } from "../../platform/streams/ndjson";
import { ancestors, getTree as pageTree, shareTree } from "./tree";
import { getImporter } from "./importer";
import { downloadLink, startDownload } from "./download";
import { captureSession } from "../auth/session-guard";
import type { SessionManager } from "../auth/session";
import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import type { ApiResult } from "../../platform/http/result";
import { reportFailure, withAdvice } from "./failure";
import {
  foldersSchema,
  snapshotEventSchema,
  grepSchema,
  snapshotsSchema,
  quotaSchema,
  nameSearchSchema,
  replaceSchema,
} from "./sandbox-schemas";
import type { SnapshotEvent, SandboxSnapshot, TreeNode } from "./sandbox-schemas";

type Toast = (message: string, type?: string) => void;
interface Choice {
  id: string;
  label: string;
  tone: string;
}

interface FilesContext {
  session?: SessionManager | undefined;
  showToast: Toast;
  http: HttpClient;
  openConfirm(title: string, text: string, danger?: boolean, ok?: string, cancel?: string): Promise<boolean>;
  openPrompt(title: string, value: string, hint?: string): Promise<string | null | undefined>;
  openChoice?: (title: string, text: string, choices: Choice[]) => Promise<string | null | undefined>;
}

interface EditorMonaco {
  revealPositionInCenter(p: { lineNumber: number; column: number }): void;
  setPosition(p: { lineNumber: number; column: number }): void;
  focus(): void;
}

export interface Tab {
  path: string;
  name: string;
  [key: string]: unknown;
}

interface FilesRefs {
  sandboxFiles: Ref<TreeNode[]>;
  treeComplete?: Ref<boolean>;
  sandboxQuota: Ref<unknown>;
  isLoadingFiles: Ref<boolean>;
  sandboxSearch: Ref<string>;
  sandboxSearchMode: Ref<string>;
  sandboxSearchResults: Ref<SearchResult[]>;
  isSearchingSandbox: Ref<boolean>;
  sandboxFileInput: Ref<HTMLInputElement | null>;
  sandboxFolderInput: Ref<HTMLInputElement | null>;
  showImportMenu: Ref<boolean>;
  openTabs: Ref<Tab[]>;
  activeTabPath: Ref<string | null>;
  editorFilePath?: Ref<string | null>;
  models: Record<string, unknown>;
  originalFileContent: Record<string, string | undefined>;
  monacoRef: { instance: EditorMonaco | null };
  showHiddenFiles?: Ref<boolean>;
}

export interface FilesCallbacks {
  _sbUrl?: (e: string) => string;
  openFile?: (path: string, force?: boolean) => Promise<unknown>;
  closeTab?: (path: string, ev: unknown, force?: boolean) => Promise<unknown> | unknown;
  _migrateModel?: (from: string, to: string) => void;
  _gitAutoRefresh?: () => void;
  isSpecialPath?: (path: string) => boolean;
  isPathDirty?: (path: string) => boolean;
  onFilesReplaced?: (paths: string[]) => Promise<unknown> | unknown;
  setBaseMtime?: (path: string, mtime: number) => void;
  onPathsMoved?: (from: string, to: string) => void;
  beforeJump?: () => void;
}

export interface SearchResult {
  path: string;
  line?: number | null;
  col?: number | null;
  pre?: string;
  hit?: string;
  post?: string;
  type?: string;
  name?: string;
  [key: string]: unknown;
}

interface ReplacePreviewData {
  total: number | undefined;
  truncated: boolean;
  files: Array<{
    path: string;
    count: number;
    dirty: boolean;
    on: boolean;
    samples?: Array<{ line: number; before: string; after: string }>;
    [key: string]: unknown;
  }>;
}

interface SnapshotProgress {
  pct: number;
  files_done: number;
  total_files: number;
  bytes_done: number;
  total_bytes: number;
  current_file: string;
  phase: string;
}

const EMPTY_PROGRESS: SnapshotProgress = {
  pct: 0,
  files_done: 0,
  total_files: 0,
  bytes_done: 0,
  total_bytes: 0,
  current_file: "",
  phase: "",
};

const POST = { method: "POST" } as const;
/** Entries read ahead of the folders opened, breadth first: a smaller sandbox is read whole. */
const TREE_BUDGET = 10_000;
/** Direct entries of one folder the server sends at most. */
const FOLDER_MAX = 20_000;

/** True when a list load failed in a way worth one message: outage or unreadable reply, not a 4xx refusal or session end. */
function shouldSignal(r: ApiResult<unknown>): boolean {
  return r.type === "server" || r.type === "network" || r.type === "invalid";
}

function swallowErrors(fn: () => unknown): void {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch((err: unknown) => log.warn("[editor] editor callback rejected:", err));
  } catch (err) {
    log.warn("[editor] editor callback threw:", err);
  }
}

/** Sandbox explorer: tree, quota, files and folders (create, rename, delete, download, move). */
export function setupEditorSandboxFs(refs: FilesRefs, ctx: FilesContext, callbacks: FilesCallbacks = {}) {
  const {
    sandboxFiles,
    sandboxQuota,
    isLoadingFiles,
    sandboxSearch,
    sandboxSearchMode,
    sandboxSearchResults,
    isSearchingSandbox,
    sandboxFileInput,
    sandboxFolderInput,
    showImportMenu,
    openTabs,
    activeTabPath,
    models,
    originalFileContent,
    monacoRef,
    showHiddenFiles,
  } = refs;
  const { showToast, http, openConfirm, openPrompt } = ctx;
  const sbUrl = callbacks._sbUrl ?? ((e: string) => "/api/sandbox/" + e);
  const openFile = callbacks.openFile ?? (() => Promise.resolve());
  const closeTab = callbacks.closeTab ?? (() => undefined);
  const migrateModel = callbacks._migrateModel ?? (() => undefined);
  const gitAutoRefresh = callbacks._gitAutoRefresh ?? (() => undefined);
  const isSpecialPath = callbacks.isSpecialPath ?? (() => false);
  const isPathDirty = callbacks.isPathDirty ?? (() => false);
  const onFilesReplaced = callbacks.onFilesReplaced ?? (() => undefined);
  const onPathsMoved = callbacks.onPathsMoved ?? (() => undefined);
  const tree = pageTree;
  const cache = (): boolean => !!showHiddenFiles?.value;

  function walk(visit: (n: TreeNode) => boolean | void, from = sandboxFiles.value): void {
    const stack = [...from].reverse();
    while (stack.length) {
      const n = stack.pop();
      if (!n) continue;
      const descend = visit(n);
      if (descend === true && n.children) stack.push(...[...n.children].reverse());
    }
  }

  function findNode(path: string): TreeNode | null {
    let found: TreeNode | null = null;
    walk((n) => {
      if (found) return false;
      if (n.path === path) {
        found = n;
        return false;
      }
      return n.type === "folder" && path.startsWith(n.path + "/");
    });
    return found;
  }

  // ==============================================================
  //  Tree and quota
  // ==============================================================

  const treeTruncated: Ref<{ max: number } | null> = ref(null);
  const treeComplete = refs.treeComplete ?? ref(true);
  /** Folders read so far: mtime, direct items (a subfolder without `children` is not read), cut at the server's cap. */
  const folders = new Map<string, { mtime: string; items: TreeNode[]; truncated: boolean }>();

  /** The tree rebuilt from the folders read; folders no longer reachable from the root are forgotten. */
  function rebuild(): void {
    const reached = new Set<string>();
    let complete = true;
    let cut = false;
    const build = (path: string): TreeNode[] => {
      const f = folders.get(path);
      reached.add(path);
      if (f?.truncated) cut = true;
      return (f?.items ?? []).map((n) => {
        if (n.type !== "folder") return n;
        if (!folders.has(n.path)) {
          complete = false;
          return n;
        }
        return { ...n, children: build(n.path) };
      });
    };
    const items = build("");
    for (const p of folders.keys()) if (!reached.has(p)) folders.delete(p);
    sandboxFiles.value = shareTree(sandboxFiles.value, items);
    treeComplete.value = complete;
    treeTruncated.value = cut ? { max: FOLDER_MAX } : null;
  }

  /** Open folders on screen (every ancestor open too) not read yet. */
  function openNotRead(): string[] {
    const open = tree().state.open;
    return [...open].filter((p) => !folders.has(p) && ancestors(p).every((a) => open.has(a)));
  }

  /** Reads the missing open folders, the known ones only if they changed, and more breadth first within the budget. */
  async function readTree(): Promise<ApiResult<unknown>> {
    const paths = folders.has("") ? openNotRead() : ["", ...openNotRead()];
    const known = Object.fromEntries([...folders].map(([p, f]) => [p, f.mtime]));
    let loaded = 0;
    for (const f of folders.values()) loaded += f.items.length;
    const r = await http.request(sbUrl("tree"), POST, {
      json: { paths, known, hidden: cache(), budget: Math.max(0, TREE_BUDGET - loaded) },
      schema: foldersSchema,
    });
    if (r.type !== "ok") return r;
    for (const g of r.value.gone) {
      for (const p of folders.keys()) if (p === g || p.startsWith(g + "/")) folders.delete(p);
      tree().setOpen(g, false);
    }
    for (const f of r.value.folders)
      folders.set(f.path, { mtime: f.mtime_ns, items: f.items, truncated: f.truncated });
    rebuild();
    return r;
  }
  watch(
    () => tree().state.open,
    () => {
      if (folders.has("") && openNotRead().length) void loadSandboxFiles();
    },
    { deep: true },
  );

  // Concurrent calls merged: one load in flight and at most one final reload.
  let treeInFlight: Promise<void> | null = null;
  let treeAgain = false;
  function loadSandboxFiles(): Promise<void> {
    if (treeInFlight) {
      treeAgain = true;
      return treeInFlight;
    }
    treeInFlight = (async () => {
      try {
        do {
          treeAgain = false;
          await loadTreeOnce();
        } while (treeAgain);
      } finally {
        treeInFlight = null;
      }
    })();
    return treeInFlight;
  }

  let treeFailing = false;
  /** Shows the refresh failure once per streak, until a refresh succeeds again. */
  function signalTreeFailure(r: ApiResult<unknown>, alive: () => boolean): void {
    log.warnThrottled("editor:tree refresh failed", "[editor] file tree refresh failed:", r.type);
    if (!alive() || treeFailing || !shouldSignal(r)) return;
    treeFailing = true;
    showToast(withAdvice(t("editor:files.tree_not_refreshed")), "error");
  }

  async function loadTreeOnce(): Promise<void> {
    isLoadingFiles.value = true;
    const alive = captureSession(ctx.session);
    try {
      const r = await readTree();
      if (r.type === "ok") treeFailing = false;
      else signalTreeFailure(r, alive);
    } finally {
      isLoadingFiles.value = false;
    }
    scheduleQuotaRefresh();
  }

  function toggleHiddenFiles(): void {
    if (!showHiddenFiles) return;
    showHiddenFiles.value = !showHiddenFiles.value;
    try {
      localStorage.setItem("elpis.showHiddenFiles", showHiddenFiles.value ? "1" : "0");
    } catch (err) {
      log.debug("[editor] hidden files preference not stored:", err);
    }
    folders.clear();
    void loadSandboxFiles();
  }

  let quotaTimer: ReturnType<typeof setTimeout> | null = null;
  async function loadSandboxQuota(): Promise<void> {
    const r = await http.request(sbUrl("quota"), {}, { schema: quotaSchema });
    // Quota refreshed silently: the client logs a refusal or an unreadable reply.
    if (r.type === "ok") sandboxQuota.value = r.value;
    else if (r.type === "network")
      log.warnThrottled("editor:quota refresh failed", "[editor] quota refresh failed:", r.reason);
  }

  /** Quota refresh after an operation (600 ms; close calls merged). */
  function scheduleQuotaRefresh(): void {
    if (quotaTimer) clearTimeout(quotaTimer);
    quotaTimer = setTimeout(() => {
      quotaTimer = null;
      void loadSandboxQuota();
    }, 600);
  }

  // ==============================================================
  //  File operations
  // ==============================================================

  /** A file leaves by a direct link; a folder or a selection is zipped by the server, the browser shows the progress. */
  async function downloadFile(path: string): Promise<void> {
    const targets = tree().targetsFor(path);
    if (targets.length === 1 && findNode(path)?.type !== "folder") {
      downloadLink(sbUrl("download?path=") + encodeURIComponent(path), path.split("/").pop() || "fichier");
      return;
    }
    if (!targets.length) return;
    showToast(t("editor:files.preparing_download"), "info");
    const r = await startDownload(http, targets);
    reportFailure(showToast, r, withAdvice(t("editor:files.download_failed")), { detail: true });
  }

  async function askName(parent: unknown, kind: "folder" | "file"): Promise<string | null> {
    const p = typeof parent === "string" ? parent : "";
    const isFolder = kind === "folder";
    const label = p
      ? isFolder
        ? t("editor:files.new_folder_in", { path: p })
        : t("editor:files.new_file_in", { path: p })
      : isFolder
        ? t("editor:files_menu.new_folder")
        : t("editor:explorer.new_file");
    const hint = p
      ? isFolder
        ? t("editor:files.folder_name_hint")
        : t("editor:files.file_name_hint")
      : isFolder
        ? t("editor:files.folder_example")
        : t("editor:files.file_example");
    const name = await openPrompt(label, "", hint);
    if (!name || !name.trim()) return null;
    return p ? p + "/" + name.trim() : name.trim();
  }

  async function createFolder(parentPath?: unknown): Promise<void> {
    const fullPath = await askName(parentPath, "folder");
    if (!fullPath) return;
    const r = await http.request(sbUrl("mkdir"), POST, { json: { path: fullPath } });
    if (r.type === "ok") {
      showToast(t("editor:files.folder_created"));
      void loadSandboxFiles();
    } else reportFailure(showToast, r, withAdvice(t("editor:files.create_folder_failed")), { detail: true });
  }

  async function createFile(parentPath?: unknown): Promise<void> {
    const fullPath = await askName(parentPath, "file");
    if (!fullPath) return;
    // `if_absent`: a name already taken is never emptied.
    const r = await http.request(sbUrl("save"), POST, {
      json: { path: fullPath, content: "", if_absent: true },
    });
    if (r.type === "conflict") {
      const choice = ctx.openChoice
        ? await ctx.openChoice(t("editor:files.already_exists"), fullPath, [
            { id: "open", label: t("common:actions.open"), tone: "primary" },
          ])
        : null;
      if (choice === "open") await openFile(fullPath, true);
      return;
    }
    if (r.type === "ok") {
      showToast(t("editor:files.file_created"));
      await loadSandboxFiles();
      await openFile(fullPath, true);
    } else reportFailure(showToast, r, withAdvice(t("editor:files.create_file_failed")), { detail: true });
  }

  /** Models, reference contents, tabs and the active tab follow a rename or a move. */
  function migratePaths(oldPath: string, newPath: string, newName: string, tolerant: boolean): void {
    const isUnder = (p: string): boolean => p === oldPath || p.startsWith(oldPath + "/");
    const toNew = (p: string): string => (p === oldPath ? newPath : newPath + p.substring(oldPath.length));
    for (const p of Object.keys(models).filter(isUnder)) {
      const migrated = toNew(p);
      if (tolerant) swallowErrors(() => migrateModel(p, migrated));
      else migrateModel(p, migrated);
      if (originalFileContent[p] !== undefined) {
        originalFileContent[migrated] = originalFileContent[p];
        delete originalFileContent[p];
      }
    }
    swallowErrors(() => onPathsMoved(oldPath, newPath));
    openTabs.value = openTabs.value.map((t) => {
      if (t.path === oldPath) return { ...t, path: newPath, name: newName };
      if (t.path.startsWith(oldPath + "/")) {
        const np = toNew(t.path);
        return { ...t, path: np, name: np.split("/").pop() ?? np };
      }
      return t;
    });
    const active = activeTabPath.value;
    if (active && isUnder(active)) activeTabPath.value = toNew(active);
  }

  // Moves queued (one per dragged item); a close duplicate is ignored.
  let moveChain: Promise<void> = Promise.resolve();
  let lastMove = { key: "", a: 0 };
  function moveItem(oldPath: string, newParentPath?: string | null): Promise<void> {
    if (!oldPath) return moveChain;
    const key = oldPath + "\u0000" + (newParentPath || "");
    if (lastMove.key === key && Date.now() - lastMove.a < 1500) return moveChain;
    lastMove = { key, a: Date.now() };
    moveChain = moveChain
      .then(() => moveOne(oldPath, newParentPath))
      .catch((err: unknown) => log.warn("[editor] move chain step failed:", err));
    return moveChain;
  }

  async function moveOne(oldPath: string, newParentPath?: string | null): Promise<void> {
    const fileName = oldPath.split("/").pop() ?? oldPath;
    const newPath = newParentPath ? newParentPath + "/" + fileName : fileName;
    if (oldPath === newPath) return;
    const r = await http.request(sbUrl("rename"), POST, { json: { old_path: oldPath, new_path: newPath } });
    try {
      if (r.type === "ok") {
        showToast(t("editor:files.moved_to", { path: newParentPath || "/" }));
        gitAutoRefresh();
        migratePaths(oldPath, newPath, fileName, false);
      } else reportFailure(showToast, r, withAdvice(t("editor:files.move_failed")), { detail: true });
    } finally {
      await loadSandboxFiles();
    }
  }

  async function renameItem(oldPath: string): Promise<void> {
    // Only the name is asked (never the full path): the parent is rebuilt.
    const oldBase = oldPath.split("/").pop() ?? oldPath;
    const parent = oldPath.includes("/") ? oldPath.substring(0, oldPath.lastIndexOf("/")) : "";
    const typed = await openPrompt(t("common:actions.rename"), oldBase, t("editor:files.new_name"));
    if (!typed) return;
    const newName = typed.trim();
    if (!newName || newName === oldBase) return;
    if (newName.includes("/") || newName.includes("\\")) {
      showToast(t("editor:files.name_has_slash"), "error");
      return;
    }
    const newPath = parent ? parent + "/" + newName : newName;
    // Viewers (image, hex, Office, binary): close then reopen, their states do not migrate.
    const special = isSpecialPath(newPath) || isSpecialPath(oldPath);
    const r = await http.request(sbUrl("rename"), POST, { json: { old_path: oldPath, new_path: newPath } });
    if (r.type !== "ok") {
      reportFailure(showToast, r, withAdvice(t("editor:files.rename_failed")), { detail: true });
      return;
    }
    showToast(t("editor:files.renamed"));
    gitAutoRefresh();
    if (special) {
      if (openTabs.value.some((t) => t.path === oldPath)) {
        try {
          await closeTab(oldPath, null, !isPathDirty(oldPath));
        } catch (err) {
          log.debug("[editor] tab already closed:", err);
        }
        try {
          await openFile(newPath, true);
        } catch (err) {
          log.warn("[editor] reopen after rename failed:", err);
        }
      }
      await loadSandboxFiles();
      return;
    }
    // Model migrated in place (cursor, scroll, modified state); the undo stack starts over.
    migratePaths(oldPath, newPath, newName, true);
    await loadSandboxFiles();
  }

  async function deleteFile(path: string): Promise<void> {
    const targets = tree().targetsFor(path);
    if (!targets.length) return;
    const confirmed =
      targets.length > 1
        ? await openConfirm(
            t("editor:files.delete_items_title", { count: targets.length }),
            targets.join("\n"),
            true,
          )
        : await openConfirm(t("editor:files.delete_item_title"), path, true);
    if (!confirmed) return;
    const roots = targets.filter((t) => !targets.some((o) => o !== t && t.startsWith(o + "/")));
    // Tabs closed before the requests, without confirmation (loss accepted), folders included.
    for (const target of roots) {
      const doomed = openTabs.value
        .map((t) => t.path)
        .filter((p) => p === target || p.startsWith(target + "/"));
      for (const p of doomed) {
        try {
          await closeTab(p, null, true);
        } catch (err) {
          log.debug("[editor] tab already closed:", err);
        }
      }
    }
    let failures = 0;
    let sessionEnded = false;
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < roots.length) {
        const target = roots[next++] ?? "";
        const r = await http.request(sbUrl("delete?path=") + encodeURIComponent(target), {
          method: "DELETE",
        });
        if (r.type === "ok") continue;
        failures++;
        if (r.type === "expired" || r.type === "stale") sessionEnded = true;
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, roots.length) }, worker));
    tree().clearSelection();
    await loadSandboxFiles();
    gitAutoRefresh();
    if (failures) {
      // Session ended: already announced, nothing to add.
      if (!sessionEnded)
        showToast(
          failures === roots.length
            ? withAdvice(t("editor:files.delete_failed"))
            : t("editor:files.items_not_deleted", { count: failures }),
          "error",
        );
    } else
      showToast(
        targets.length > 1
          ? t("editor:files.items_deleted", { count: targets.length })
          : t("editor:tree.git.deleted"),
      );
  }

  function copyName(path: string, n: number): string {
    const slash = path.lastIndexOf("/");
    const dir = slash >= 0 ? path.slice(0, slash + 1) : "";
    const base = path.slice(slash + 1);
    const dot = base.lastIndexOf(".");
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : "";
    return dir + stem + " copie" + (n > 1 ? " " + n : "") + ext;
  }

  async function duplicateItem(path: string): Promise<void> {
    if (!path) return;
    let n = 1;
    let dst = copyName(path, 1);
    while (findNode(dst) && n < 100) {
      n++;
      dst = copyName(path, n);
    }
    const isFolder = findNode(path)?.type === "folder";
    const r = await http.request(sbUrl("copy"), POST, { json: { src: path, dst } });
    if (r.type !== "ok") {
      reportFailure(showToast, r, withAdvice(t("editor:files.copy_failed")), { detail: true });
      return;
    }
    await loadSandboxFiles();
    gitAutoRefresh();
    tree().reveal(dst);
    tree().select(dst, "single");
    if (!isFolder) await openFile(dst, true);
    showToast(t("editor:files.copy_created", { name: dst.split("/").pop() ?? dst }));
  }

  // ==============================================================
  //  Search and replace
  // ==============================================================

  const searchCase = ref(false);
  const searchRegex = ref(false);
  const searchGlob = ref("");
  const searchTruncated = ref(false);
  const searchError = ref("");
  /** Search failure message (nothing after a session end); `detail`: the server text for a refusal. */
  function searchErrorText(r: ApiResult<unknown>, detail: boolean): string {
    const message = withAdvice(t("editor:files.search_failed"));
    return failureMessage(r, message, { detail, network: message }) ?? "";
  }
  const showReplace = ref(false);
  const replaceText = ref("");
  const replacePreview: Ref<ReplacePreviewData | null> = ref(null);
  const replaceBusy = ref(false);
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  // Staleness token: a slow reply arriving after a newer one is ignored.
  let searchSeq = 0;

  async function runSearch(val: string, mode: string): Promise<void> {
    if (!val || !val.trim()) {
      searchSeq++;
      sandboxSearchResults.value = [];
      isSearchingSandbox.value = false;
      return;
    }
    const seq = ++searchSeq;
    const alive = captureSession(ctx.session);
    isSearchingSandbox.value = true;
    searchError.value = "";
    replacePreview.value = null;
    try {
      if (mode === "content") {
        const r = await http.request(sbUrl("grep"), POST, {
          json: {
            query: val,
            regex: searchRegex.value,
            case_sensitive: searchCase.value,
            glob: (searchGlob.value || "").trim(),
            include_hidden: cache(),
          },
          schema: grepSchema,
        });
        if (seq !== searchSeq) return;
        if (r.type === "ok") {
          const d = r.value;
          searchTruncated.value = !!d.truncated;
          sandboxSearchResults.value = (d.matches ?? []).map((m) => ({
            path: m.path,
            line: m.line,
            col: m.col,
            preview: m.snippet,
            pre: m.snippet.slice(0, m.match_start),
            hit: m.snippet.slice(m.match_start, m.match_end),
            post: m.snippet.slice(m.match_end),
          }));
        } else {
          sandboxSearchResults.value = [];
          if (alive()) searchError.value = searchErrorText(r, true);
        }
        return;
      }
      const r = await http.request(
        sbUrl("search?q=") + encodeURIComponent(val.trim()) + "&mode=" + mode,
        {},
        { schema: nameSearchSchema },
      );
      if (seq !== searchSeq) return;
      if (r.type === "ok") sandboxSearchResults.value = r.value.items ?? [];
      else {
        log.warnThrottled("editor:name search failed", "[editor] name search failed:", r.type);
        if (alive()) searchError.value = searchErrorText(r, false);
      }
    } finally {
      if (seq === searchSeq) isSearchingSandbox.value = false;
    }
  }

  const rerunContentSearch = (): void => {
    if (sandboxSearch.value.trim() && sandboxSearchMode.value === "content")
      void runSearch(sandboxSearch.value, "content");
  };
  watch([searchCase, searchRegex], rerunContentSearch);
  let globTimer: ReturnType<typeof setTimeout> | undefined;
  watch(searchGlob, () => {
    clearTimeout(globTimer);
    globTimer = setTimeout(rerunContentSearch, 350);
  });

  const searchResultGroups = computed(() => {
    const groups: Array<{ path: string; items: SearchResult[] }> = [];
    const index = new Map<string, { path: string; items: SearchResult[] }>();
    for (const r of sandboxSearchResults.value) {
      if (!r || r.line == null) continue;
      let g = index.get(r.path);
      if (!g) {
        g = { path: r.path, items: [] };
        index.set(r.path, g);
        groups.push(g);
      }
      g.items.push(r);
    }
    return groups;
  });

  function replaceBody(extra: Record<string, unknown>): Record<string, unknown> {
    return {
      query: sandboxSearch.value,
      replacement: replaceText.value,
      regex: searchRegex.value,
      case_sensitive: searchCase.value,
      glob: (searchGlob.value || "").trim(),
      include_hidden: cache(),
      ...extra,
    };
  }

  async function previewReplace(): Promise<void> {
    if (!sandboxSearch.value || replaceBusy.value) return;
    replaceBusy.value = true;
    try {
      const r = await http.request(sbUrl("replace"), POST, {
        json: replaceBody({ dry_run: true }),
        schema: replaceSchema,
      });
      if (r.type !== "ok") {
        reportFailure(showToast, r, withAdvice(t("editor:files.preview_failed")), { detail: true });
        return;
      }
      const d = r.value;
      // An open AND modified tab is excluded: rewriting it would conflict with the work in progress.
      replacePreview.value = {
        total: d.total,
        truncated: !!d.truncated,
        files: (d.files ?? []).map((f) => ({ ...f, dirty: !!isPathDirty(f.path), on: !isPathDirty(f.path) })),
      };
      if (!replacePreview.value.files.length) showToast(t("editor:files.no_occurrence"), "info");
    } finally {
      replaceBusy.value = false;
    }
  }

  const replaceSelectedCount = computed(() => {
    const p = replacePreview.value;
    if (!p) return 0;
    return p.files.filter((f) => f.on).reduce((n, f) => n + f.count, 0);
  });

  async function applyReplace(): Promise<void> {
    const p = replacePreview.value;
    if (!p || replaceBusy.value) return;
    // `dirty` re-read when applying: a tab modified since the preview is excluded.
    const chosenPaths = (): string[] =>
      p.files.filter((f) => f.on && !f.dirty && !isPathDirty(f.path)).map((f) => f.path);
    if (!chosenPaths().length) {
      showToast(t("editor:files.nothing_to_change"), "info");
      return;
    }
    let paths = chosenPaths();
    const ok = await openConfirm(
      t("editor:files.replace_title", { count: paths.length }),
      t("editor:files.replace_text", {
        count: replaceSelectedCount.value,
        search: sandboxSearch.value,
        replacement: replaceText.value,
      }),
      true,
      t("editor:explorer.replace"),
    );
    if (!ok) return;
    paths = chosenPaths();
    if (!paths.length) return;
    replaceBusy.value = true;
    try {
      const r = await http.request(sbUrl("replace"), POST, {
        json: replaceBody({ paths }),
        schema: replaceSchema,
      });
      if (r.type !== "ok") {
        // An outage after sending may have rewritten files: never "nothing changed".
        if (r.type === "network" || r.type === "server" || r.type === "invalid")
          showToast(t("editor:files.replace_unconfirmed"), "error");
        else reportFailure(showToast, r, withAdvice(t("editor:files.replace_failed")), { detail: true });
        return;
      }
      const d = r.value;
      const files = d.files;
      await onFilesReplaced(files.map((f) => f.path));
      replacePreview.value = null;
      const skippedCount = d.skipped.length;
      if (d.failed) {
        showToast(
          t("editor:files.replace_interrupted", {
            path: d.failed.path,
            error: String(d.failed.error),
            count: files.length,
          }),
          "error",
        );
      } else {
        showToast(
          skippedCount
            ? t("editor:files.replaced_skipped", {
                total: d.total,
                files: files.length,
                skipped: skippedCount,
              })
            : t("editor:files.replaced", { total: d.total, count: files.length }),
          skippedCount ? "warning" : undefined,
        );
      }
      gitAutoRefresh();
      void runSearch(sandboxSearch.value, "content");
    } finally {
      replaceBusy.value = false;
    }
  }

  watch(sandboxSearch, (val) => {
    clearTimeout(searchTimer);
    if (!val || !val.trim()) {
      searchSeq++;
      sandboxSearchResults.value = [];
      isSearchingSandbox.value = false;
      return;
    }
    isSearchingSandbox.value = true;
    searchTimer = setTimeout(() => void runSearch(val, sandboxSearchMode.value), 350);
  });
  watch(sandboxSearchMode, () => {
    // Content/Name switch: the two modes differ in shape; results purged and pending delay cancelled.
    clearTimeout(searchTimer);
    searchSeq++;
    sandboxSearchResults.value = [];
    if (sandboxSearch.value.trim()) void runSearch(sandboxSearch.value, sandboxSearchMode.value);
  });

  const filteredFilesList = computed(() => {
    const q = (sandboxSearch.value || "").trim().toLowerCase();
    if (!q) return [];
    const results: TreeNode[] = [];
    walk((n) => {
      if (n.name.toLowerCase().includes(q)) results.push(n);
      return n.type === "folder";
    });
    return results;
  });

  function openFileAtLine(path: string, line?: number | null, col?: number | null): Promise<void> {
    callbacks.beforeJump?.();
    return openFile(path, false).then(() => {
      // A viewer has no lines: do not steal focus from a hidden Monaco.
      if (!line || !monacoRef.instance || isSpecialPath(path)) return;
      setTimeout(() => {
        const ed = monacoRef.instance;
        if (!ed) return;
        try {
          const pos = { lineNumber: line, column: col || 1 };
          ed.revealPositionInCenter(pos);
          ed.setPosition(pos);
          ed.focus();
        } catch (err) {
          log.debug("[editor] cursor reveal skipped:", err);
        }
      }, 150);
    });
  }

  // ==============================================================
  //  Import (files and folders)
  // ==============================================================

  function triggerSandboxImport(type?: string): void {
    showImportMenu.value = false;
    const target =
      type === "folder" && sandboxFolderInput.value ? sandboxFolderInput.value : sandboxFileInput.value;
    if (!target) return;
    target.value = "";
    target.click();
  }

  /** Delegates to the page importer: space pre-check, batches, cancellable progress. */
  async function handleSandboxImport(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const files = input?.files;
    if (!files || files.length === 0) return;
    try {
      await getImporter()?.files(files, "");
    } catch {
      showToast(t("common:errors.network"), "error");
    }
    if (input) input.value = "";
    if (sandboxFileInput.value) sandboxFileInput.value.value = "";
  }

  // ==============================================================
  //  Sandbox snapshots (full archive and restore, NDJSON stream)
  // ==============================================================

  const snapshots: Ref<SandboxSnapshot[]> = ref([]);
  const snapshotsMax = ref(10);
  const snapshotBusy: Ref<"idle" | "create" | "restore"> = ref("idle");
  const snapshotProgress: Ref<SnapshotProgress> = ref({ ...EMPTY_PROGRESS });
  const showSnapshotPanel = ref(false);
  const snapshotName = ref("");
  // Restore interrupted server-side: { snap_id, ts } or null.
  const restoreIncomplete: Ref<{ ts?: number | undefined; [key: string]: unknown } | null> = ref(null);

  function resetProgress(): void {
    snapshotProgress.value = { ...EMPTY_PROGRESS };
  }

  async function loadSnapshots(): Promise<void> {
    const alive = captureSession(ctx.session);
    const r = await http.request("/api/sandbox/snapshots", {}, { schema: snapshotsSchema });
    if (r.type !== "ok") {
      signalSnapshotsFailure(r, alive);
      return;
    }
    snapshotsFailing = false;
    snapshots.value = r.value.items ?? [];
    snapshotsMax.value = r.value.max || 10;
    restoreIncomplete.value = r.value.last_restore_incomplete ?? null;
  }
  let snapshotsFailing = false;
  function signalSnapshotsFailure(r: ApiResult<unknown>, alive: () => boolean): void {
    log.warnThrottled("editor:snapshots list failed", "[editor] snapshots list failed:", r.type);
    if (!alive() || snapshotsFailing || !shouldSignal(r)) return;
    snapshotsFailing = true;
    showToast(withAdvice(t("editor:files.snapshots_not_refreshed")), "error");
  }

  async function dismissRestoreIncomplete(): Promise<void> {
    const previous = restoreIncomplete.value;
    restoreIncomplete.value = null;
    const r = await http.request("/api/sandbox/snapshots/restore-marker", { method: "DELETE" });
    if (r.type === "ok") return;
    restoreIncomplete.value = previous;
    reportFailure(showToast, r, withAdvice(t("editor:files.clear_alert_failed")));
  }

  function restoreIncompleteWhen(): string {
    const ts = restoreIncomplete.value?.ts;
    if (!ts) return "";
    try {
      return formatDateTime(ts * 1000);
    } catch (err) {
      log.debug("[editor] date format failed:", err);
      return "";
    }
  }

  function applyProgress(evt: SnapshotEvent): void {
    const p = snapshotProgress.value;
    const numberOr = (v: unknown, fallback: number): number => (typeof v === "number" ? v : fallback);
    const stringOr = (v: unknown): string => (typeof v === "string" ? v : "");
    if (evt.event === "start") {
      snapshotProgress.value = {
        ...EMPTY_PROGRESS,
        total_files: numberOr(evt["total_files"], 0),
        total_bytes: numberOr(evt["total_bytes"], 0),
        phase: stringOr(evt["phase"]),
      };
    } else if (evt.event === "phase") {
      snapshotProgress.value = { ...p, phase: stringOr(evt["phase"]) };
    } else if (evt.event === "progress") {
      // `current_file` is a snapshot (cleared if missing), the phase persists (kept).
      snapshotProgress.value = {
        pct: numberOr(evt["pct"], p.pct),
        files_done: numberOr(evt["files_done"], p.files_done),
        total_files: numberOr(evt["total_files"], p.total_files),
        bytes_done: numberOr(evt["bytes_done"], p.bytes_done),
        total_bytes: numberOr(evt["total_bytes"], p.total_bytes),
        current_file: stringOr(evt["current_file"]),
        phase: stringOr(evt["phase"]) || p.phase,
      };
    }
  }

  /** Progress stream of a create or restore; returns the last event and the error message. */
  async function followStream(res: Response): Promise<{ last: SnapshotEvent | null; error: string | null }> {
    let last: SnapshotEvent | null = null;
    let error: string | null = null;
    if (!res.body) return { last, error };
    for await (const raw of readNdjson(res.body, { onInvalidLine: () => undefined })) {
      const r = snapshotEventSchema.safeParse(raw);
      if (!r.success) continue;
      applyProgress(r.data);
      last = r.data;
      if (r.data.event === "error") error = r.data.message;
    }
    return { last, error };
  }

  /** Create or restore: the NDJSON progress stream is read from the `Response` returned by the client (status and session already checked). */
  async function runSnapshot(
    mode: "create" | "restore",
    url: string,
    body: Record<string, unknown> | undefined,
    failMessage: string,
  ): Promise<SnapshotEvent | null> {
    snapshotBusy.value = mode;
    resetProgress();
    let outcome: { last: SnapshotEvent | null; error: string | null };
    try {
      const r = await (body ? http.response(url, POST, { json: body }) : http.response(url, POST));
      if (r.type !== "ok") {
        reportFailure(showToast, r, withAdvice(failMessage), { detail: true });
        return null;
      }
      try {
        outcome = await followStream(r.value);
      } catch (e) {
        log.warn("[editor] snapshot progress stream interrupted:", e);
        outcome = { last: null, error: t("editor:files.snapshot_interrupted") };
      }
    } finally {
      snapshotBusy.value = "idle";
    }
    if (outcome.error) {
      showToast(outcome.error, "error");
      return null;
    }
    return outcome.last?.event === "done" ? outcome.last : null;
  }

  async function createSnapshot(): Promise<void> {
    if (snapshotBusy.value !== "idle") return;
    const name = (snapshotName.value || "").trim();
    const result = await runSnapshot(
      "create",
      "/api/sandbox/snapshots/create",
      { name },
      t("editor:files.snapshot_create_failed"),
    );
    if (!result) return;
    snapshotName.value = "";
    showToast(t("editor:files.snapshot_created"));
    await loadSnapshots();
    resetProgress();
  }

  async function deleteSnapshot(snapId: string): Promise<void> {
    const confirmed = await openConfirm(
      t("editor:files.snapshot_delete_title"),
      t("editor:files.irreversible"),
      true,
    );
    if (!confirmed) return;
    const r = await http.request("/api/sandbox/snapshots/" + encodeURIComponent(snapId), {
      method: "DELETE",
    });
    if (r.type === "ok") {
      showToast(t("editor:files.snapshot_deleted"));
      await loadSnapshots();
    } else reportFailure(showToast, r, withAdvice(t("editor:files.delete_failed")));
  }

  async function restoreSnapshot(snapId: string, snapName?: string): Promise<void> {
    if (snapshotBusy.value !== "idle") return;
    const confirmed = await openConfirm(
      t("editor:files.snapshot_restore_title"),
      t("editor:files.snapshot_restore_text", { name: snapName || t("editor:files.this_snapshot") }),
      true,
      t("editor:banners.restore"),
      t("common:actions.cancel"),
    );
    if (!confirmed) return;
    // Modified tabs: restore refused until they are saved or closed.
    const dirtyTabs = openTabs.value.map((t) => t.path).filter((p) => isPathDirty(p));
    if (dirtyTabs.length) {
      showToast(
        t("editor:files.save_or_close_first", { names: dirtyTabs.map((p) => p.split("/").pop()).join(", ") }),
        "error",
      );
      return;
    }
    // Forced sequential close (loss already accepted) before touching the disk.
    for (const p of openTabs.value.map((t) => t.path)) {
      try {
        await closeTab(p, null, true);
      } catch (err) {
        log.debug("[editor] tab already closed:", err);
      }
    }
    const result = await runSnapshot(
      "restore",
      "/api/sandbox/snapshots/" + encodeURIComponent(snapId) + "/restore",
      undefined,
      t("editor:files.snapshot_restore_failed"),
    );
    if (!result) return;
    const n = result.event === "done" ? (result.conflicts ?? 0) : 0;
    if (result.event === "done" && n > 0) {
      const names = (result.conflict_paths ?? []).slice(0, 3).join(" ; ");
      showToast(
        names
          ? t("editor:files.restored_check_named", { count: n, names })
          : t("editor:files.restored_check", { count: n }),
        "warning",
      );
    } else showToast(t("editor:files.restored"));
    await loadSandboxFiles();
    swallowErrors(gitAutoRefresh);
    resetProgress();
  }

  function toggleSnapshotPanel(): void {
    const next = !showSnapshotPanel.value;
    showSnapshotPanel.value = next;
    if (next) void loadSnapshots();
  }

  return {
    loadSandboxFiles,
    treeTruncated,
    treeComplete,
    toggleHiddenFiles,
    loadSandboxQuota,
    scheduleQuotaRefresh,
    downloadFile,
    createFolder,
    createFile,
    moveItem,
    renameItem,
    deleteFile,
    filteredFilesList,
    openFileAtLine,
    searchCase,
    searchRegex,
    searchGlob,
    searchTruncated,
    searchError,
    searchResultGroups,
    showReplace,
    replaceText,
    replacePreview,
    replaceBusy,
    replaceSelectedCount,
    previewReplace,
    applyReplace,
    duplicateItem,
    triggerSandboxImport,
    handleSandboxImport,
    snapshots,
    snapshotsMax,
    snapshotBusy,
    snapshotProgress,
    showSnapshotPanel,
    snapshotName,
    loadSnapshots,
    createSnapshot,
    restoreSnapshot,
    deleteSnapshot,
    toggleSnapshotPanel,
    restoreIncomplete,
    dismissRestoreIncomplete,
    restoreIncompleteWhen,
  };
}
