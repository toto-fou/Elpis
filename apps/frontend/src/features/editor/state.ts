// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/state.ts — editor component state: UI refs, Monaco editors (non-reactive), per-path tables (disk content, view states, streams in progress). */
import type { SessionManager } from "../auth/session";
import type { HttpClient } from "../../platform/http/client";
import { log } from "../../platform/log";
import { computed, markRaw, ref, shallowRef } from "vue";
import type { Ref } from "vue";
import type * as M from "monaco-editor";

import type { DiskConflict, AssistantCopy } from "./disk";
import type { EditorContextMenu } from "./ai";
import type { EditorSettings } from "./instances";
import type { EditorTab } from "./tabs";
import type { TreeNode } from "./sandbox-schemas";

export type Model = M.editor.ITextModel;
export type CodeEditor = M.editor.IStandaloneCodeEditor;
export type DiffEditor = M.editor.IStandaloneDiffEditor;

/** Live editors: third-party objects never proxied, reset to `null` on release. */
interface RefMonaco {
  instance: CodeEditor | null;
  instance2: CodeEditor | null;
  diff: DiffEditor | null;
  initPromise: Promise<void> | null;
  originalModel: Model | null;
}

export interface User {
  id?: string | number;
  username?: string;
  [key: string]: unknown;
}

export interface Choice {
  id: string;
  label: string;
  tone: string;
}

/** Context provided by the root component: getters read at call time. */
export interface EditorContext {
  session?: SessionManager;
  showToast(message: string, type?: string): void;
  /** Typed REST client (given by the root): the whole editor, terminal included, goes through it. */
  http: HttpClient;
  openConfirm(title: string, text: string, danger?: boolean, ok?: string, cancel?: string): Promise<boolean>;
  openPrompt(title: string, value: string, hint?: string): Promise<string | null | undefined>;
  openChoice?: (title: string, text: string, choices: Choice[]) => Promise<string | null | undefined>;
  insertIntoChat?: (text: string) => void;
  attachFileToChat?: (path: string) => unknown;
  handleSessionExpired?: () => unknown;
  readonly showSidebar: Ref<boolean>;
  readonly features?:
    Ref<{ office_preview?: boolean; [key: string]: unknown } | null | undefined> | undefined;
  readonly availableModels?: Ref<string[]> | null | undefined;
  readonly activeModelIds?: Ref<string[]> | null | undefined;
}

export interface SharedRefs {
  user: Ref<User | null>;
  settings: Ref<EditorSettings>;
  /** URL of the editor sheet of the active skin; empty: the skin has none. */
  editorStylesheet?: Ref<string>;
}

export interface Quota {
  used_mb: number;
  quota_mb: number;
  pct: number;
  [key: string]: unknown;
}

/** Tab bar (EditorTabs component): measure and scroll. */
export interface TabStripCommands {
  measure(): void;
  scrollToTab(path: string | null): void;
}

interface TabMenuState {
  show: boolean;
  x: number;
  y: number;
  path: string;
}

/** Assistant stream writing into a tab. */
export interface StreamState {
  path: string;
  kind: string;
  createdTab: boolean;
  preSnapshot: string;
  preOriginal: string | undefined;
  preKnown?: boolean;
  curLine: number;
  curCol: number;
  startLineStream: number;
  active: boolean;
  userGrabbed: boolean;
  pendingChunk?: string;
  _flushScheduled?: boolean;
  _scrollDisp: M.IDisposable | null;
  _lastInternalAction: number;
}

/** Replaces the entry `path` of a reactive table (new object on each mutation); `null` removes it. */
export function setIn<T>(r: Ref<Record<string, T>>, path: string, value: T | null): void {
  const next = { ...r.value };
  if (value == null) delete next[path];
  else next[path] = value;
  r.value = next;
}

export function createEditorState() {
  const activeTabPath = ref<string | null>(null);
  const showHiddenFiles = ref(false);
  try {
    showHiddenFiles.value = localStorage.getItem("elpis.showHiddenFiles") === "1";
  } catch (err) {
    log.debug("[editor] hidden files preference unreadable:", err);
  }
  return {
    showEditor: ref(false),
    showExplorer: ref(true),
    explorerWidth: ref(224),
    editorFullscreen: ref(false),
    splitView: ref(false),
    splitTabPath: ref<string | null>(null),
    activePane: ref<"left" | "right">("left"),
    splitRatio: ref(50),
    splitMode: ref<"code" | "preview" | "render">("code"),
    showEscapeHint: ref(false),
    showEditorMore: ref(false),
    diskConflicts: ref<Record<string, DiskConflict>>({}),
    assistantStash: ref<Record<string, AssistantCopy>>({}),
    sandboxFiles: shallowRef<TreeNode[]>([]),
    treeComplete: ref(true),
    sandboxQuota: ref<Quota>({ used_mb: 0, quota_mb: 5120, pct: 0 }),
    isLoadingFiles: ref(false),
    showHiddenFiles,
    fileInput: ref<HTMLInputElement | null>(null),
    openTabs: ref<EditorTab[]>([]),
    activeTabPath,
    breadcrumbSegments: computed(() => {
      const p = activeTabPath.value;
      if (!p) return [];
      const parts = String(p).split("/").filter(Boolean);
      let prefix = "";
      return parts.map((name, i) => {
        prefix = prefix ? prefix + "/" + name : name;
        return { name, prefix: prefix, isLast: i === parts.length - 1 };
      });
    }),
    isEditorDirty: ref(false),
    isTypingEffect: ref(false),
    editorFilePath: ref(""),
    isDiffView: ref(false),
    editorMode: ref<"code" | "preview">("code"),
    diffBase: ref("saved"),
    sandboxSearch: ref(""),
    sandboxSearchResults: ref<Array<{ path: string; line?: number | null; [key: string]: unknown }>>([]),
    isSearchingSandbox: ref(false),
    sandboxSearchMode: ref("content"),
    sandboxFileInput: ref<HTMLInputElement | null>(null),
    sandboxFolderInput: ref<HTMLInputElement | null>(null),
    showImportMenu: ref(false),
    fimLoading: ref(false),
    fimGhostText: ref(""),
    editorCtxMenu: ref<EditorContextMenu>({
      show: false,
      x: 0,
      y: 0,
      hasSelection: false,
      selectionText: "",
      lineCount: 0,
    }),
    mdPreview: ref(false),
    svgPreview: ref(false),
    tabCtxMenu: ref<TabMenuState>({ show: false, x: 0, y: 0, path: "" }),
    dirtyTabs: ref(new Set<string>()),
    tabStripRef: ref<TabStripCommands | null>(null),
    hiddenTabsCount: ref(0),
    showTabsOverflow: ref(false),
    monacoRef: markRaw<RefMonaco>({
      instance: null,
      instance2: null,
      diff: null,
      initPromise: null,
      originalModel: null,
    }),
    /** Path → known disk content (base of the "modified"). */
    originalFileContent: {} as Record<string, string | undefined>,
    tabViewStates: Object.create(null) as Record<string, M.editor.ICodeEditorViewState>,
    /** Paths whose stream write was interrupted with the editor closed: re-read on reopening. */
    pathsNeedingReload: new Set<string>(),
    /** Paths whose last opening failed for a transient cause (not a 404). */
    openTransientFail: new Set<string>(),
    writeStreams: Object.create(null) as Record<string, StreamState>,
    /** Next save of these paths = "restore" of a version from the history. */
    restorePending: new Set<string>(),
  };
}

export type EditorState = ReturnType<typeof createEditorState>;
