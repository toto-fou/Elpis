// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/links.ts — links between the parts of the editor component: services created first, cross functions resolved at call time (table filled by `setupEditor`). */
import type { Terminal } from "@xterm/xterm";

import type { setupEditorPreview } from "./preview";
import type { setupEditorStatusBar } from "./status-bar";
import type { setupEditorDisk } from "./disk";
import type { CodeEditor, DiffEditor, Model } from "./state";
import type { setupEditorSandboxFs } from "./files";
import type { setupEditorGit } from "./git";
import type { AiProposal } from "./ai";
import type { setupEditorTabMemory } from "./tab-memory";
import type { ModelRegistry } from "./models";
import type { SaveService } from "./save-service";
import type { setupEditorTerminal } from "../terminal/sessions";
import type { setupEditorViewers } from "./viewers";

export interface SaveOptions {
  silent?: boolean;
  force?: boolean;
  path?: string | null;
  source?: string;
}

export interface OpenOptions {
  quiet?: boolean;
}

/** Editor services, created before its parts (their callbacks go through `EditorLinks`). */
export interface EditorServices {
  registry: ModelRegistry<Model>;
  models: Record<string, Model>;
  vis: ReturnType<typeof setupEditorViewers>;
  disk: ReturnType<typeof setupEditorDisk>;
  preview: ReturnType<typeof setupEditorPreview>;
  memory: ReturnType<typeof setupEditorTabMemory>;
  terminal: ReturnType<typeof setupEditorTerminal>;
  fs: ReturnType<typeof setupEditorSandboxFs>;
  git: ReturnType<typeof setupEditorGit>;
  statusBar: ReturnType<typeof setupEditorStatusBar>;
  saveService: SaveService;
}

/** Functions of one part called by another; resolved at call time. */
export interface EditorLinks {
  canon(path: string): string;
  initMonaco(): Promise<void>;
  openFile(path: string, forceReload?: boolean, opts?: OpenOptions): Promise<void>;
  switchTab(path: string): Promise<void>;
  closeTab(path: string, ev?: Event | null, force?: boolean): Promise<void>;
  tabIsDirty(path: string | null | undefined): boolean;
  saveCurrentViewState(): void;
  restoreViewStateFor(path: string): boolean;
  pushNav(): void;
  scheduleDirtyRefresh(): void;
  scrollTabIntoView(path: string | null): void;
  closeTabCtxMenu(): void;
  rememberRecent(path: string): void;
  setSplitFile(path: string): void;
  exitSplit(): void;
  enterSplitPreview(): void;
  scheduleRenderPane(): void;
  saveEditorContent(opts?: SaveOptions): Promise<void>;
  scheduleLint(path: string, code?: string): void;
  formatPython(model: Model): Promise<Array<{ range: ReturnType<Model["getFullModelRange"]>; text: string }>>;
  loadHistorySession(): Promise<void>;
  isStreamActive(path: string | null | undefined): boolean;
  updateDiffView(): void;
  showDiffForMessage(path: string, before: string | null, base?: string): void;
  proposeAiEdit(p: AiProposal): boolean;
  rejectAiProposal(opts?: { silent?: boolean }): void;
  scheduleScmRefresh(path: string): void;
  clearScm(path: string): void;
  loadHead(path: string, force?: boolean): Promise<string | null>;
  headText(path: string): string | null;
  robustLayout(): void;
  /** Right-pane editor, created when first needed. */
  rightEditor(): CodeEditor | null;
  /** Diff editor and original model, created when first needed. */
  diffs(): { diff: DiffEditor; original: Model } | null;
  smoothOpenLayout(): void;
  closeEditorCtxMenu(): void;
  openEditorCtxMenu(e: MouseEvent): void;
  editorCtxComplete(): Promise<void>;
  monacoConsumesEscape(e: KeyboardEvent): boolean;
  revealActiveInTree(path?: string): void;
  scheduleTreeRefreshAfterCommand(): void;
  registerTermLinks(term: Terminal): void;
}
