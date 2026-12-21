// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/editor.ts — editor component: creates the state and services, links their parts, initializes and releases Monaco, and returns the surface read by the root component and the templates. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, nextTick, onScopeDispose, ref, watch } from "vue";

import { canonPath } from "../../utils/pure-utils";
import { slideEnd } from "../common/glide";
import type { SessionManager } from "../auth/session";
import { setupEditorTerminal } from "../terminal/sessions";
import { setupEditorShortcutsHelp } from "./shortcuts-help";
import { setupEditorPreview } from "./preview";
import { withAdvice } from "./failure";
import { setupEditorStatusBar } from "./status-bar";
import { loadMonaco } from "./loader";
import type { Monaco } from "./monaco";
import { setupEditorDiff } from "./diff";
import { setupEditorDisk } from "./disk";
import { applyEdit, replaceContent } from "./model-writing";
import { setupEditorSave } from "./saving";
import { createEditorState, setIn } from "./state";
import type { EditorContext, Model, SharedRefs } from "./state";
import { setupEditorSandboxFs } from "./files";
import { setupEditorAssistantWrites } from "./assistant-stream";
import { setupEditorGit } from "./git";
import { setupEditorFimAi } from "./ai";
import { createEditors } from "./instances";
import type { Editors } from "./instances";
import { loadEditorSheet } from "./skin-sheet";
import { displayedUi } from "./interface";
import { registerRobotFramework, languageOf } from "./languages";
import { readTextOrBinary } from "./reading";
import type { EditorLinks, EditorServices } from "./links";
import { setupEditorTabMemory } from "./tab-memory";
import { setupEditorLayout } from "./layout";
import { ModelRegistry } from "./models";
import { setupEditorTabs } from "./open-tabs";
import { createRecentFiles, setupEditorQuickOpen } from "./quick-open";
import { nameSearchSchema } from "./sandbox-schemas";
import { setupEditorTools } from "./editor-tools";
import { setupEditorShortcuts } from "./shortcuts";
import { setupEditorResize } from "./resize";
import { SaveService } from "./save-service";
import { setupEditorRescue } from "./rescue";
import { setupEditorViewers } from "./viewers";
import { applyElpisTheme, tokensOf, themeTerminal } from "./editor-theme";
import { setupEditorSplit } from "./split-view";

const LAYOUT_KEY = "elpis.editor.layout.v1";
const QUOTA_POLL_MS = 10_000;
const sandboxUrl = (endpoint: string): string => "/api/sandbox/" + endpoint;

function readLayout(): Record<string, unknown> {
  let v: unknown;
  try {
    v = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}");
  } catch {
    v = null;
  }
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function clamp(v: unknown, low: number, high: number, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(low, Math.min(high, n)) : fallback;
}

export function setupEditor(session: SessionManager, refs: SharedRefs, ctxIn: EditorContext) {
  const { user, settings } = refs;
  const ctx: EditorContext = {
    ...ctxIn,
    session,
  };
  const { showToast, http, openConfirm } = ctx;
  const e = createEditorState();
  const { monacoRef, showEditor, openTabs, activeTabPath, originalFileContent, isEditorDirty } = e;
  const layout = readLayout();

  // Cross-function table, resolved at call time (the parts are created below).
  const l: EditorLinks = {
    canon: (p) => String(canonPath(p, settings.value.sandbox_path_display) ?? ""),
    initMonaco: () => initMonaco(),
    openFile: (p, f, o) => tabs.openFile(p, f, o),
    switchTab: (p) => tabs.switchTab(p),
    closeTab: (p, ev, f) => tabs.closeTab(p, ev, f),
    tabIsDirty: (p) => tabs._tabIsDirty(p),
    saveCurrentViewState: () => tabs._saveCurrentViewState(),
    restoreViewStateFor: (p) => tabs._restoreViewStateFor(p),
    pushNav: () => tabs._pushNav(),
    scheduleDirtyRefresh: () => tabs._scheduleDirtyRefresh(),
    scrollTabIntoView: (p) => tabs.scrollTabIntoView(p),
    closeTabCtxMenu: () => tabs.closeTabCtxMenu(),
    rememberRecent: (p) => recents._rememberRecent(p),
    setSplitFile: (p) => split.setSplitFile(p),
    exitSplit: () => split.exitSplit(),
    enterSplitPreview: () => split.enterSplitPreview(),
    scheduleRenderPane: () => split._scheduleRenderPane(),
    saveEditorContent: (o) => saving.saveEditorContent(o),
    scheduleLint: (p, c) => saving.scheduleLint(p, c),
    formatPython: (m) => saving._formatPython(m),
    loadHistorySession: () => saving.loadHistorySession(),
    isStreamActive: (p) => stream.isStreamActive(p),
    updateDiffView: () => diff.updateDiffView(),
    showDiffForMessage: (p, a, b) => diff.showDiffForMessage(p, a, b),
    proposeAiEdit: (p) => diff.proposeAiEdit(p),
    rejectAiProposal: (o) => diff.rejectAiProposal(o),
    scheduleScmRefresh: (p) => diff._scheduleScmRefresh(p),
    clearScm: (p) => diff._clearScm(p),
    loadHead: (p, f) => diff._loadHead(p, f),
    headText: (p) => diff.headText(p),
    robustLayout: () => page.robustLayout(),
    rightEditor() {
      monacoRef.instance2 = editors?.right() ?? null;
      return monacoRef.instance2;
    },
    diffs() {
      const d = editors?.diffs() ?? null;
      monacoRef.diff = d?.diff ?? null;
      monacoRef.originalModel = d?.original ?? null;
      return d;
    },
    smoothOpenLayout: () => page._smoothOpenLayout(),
    closeEditorCtxMenu: () => tools.closeEditorCtxMenu(),
    openEditorCtxMenu: (ev) => tools._openEditorCtxMenu(ev),
    editorCtxComplete: () => ai.editorCtxComplete(),
    monacoConsumesEscape: (ev) => keys.monacoConsumesEscape(ev),
    revealActiveInTree: (p) => tools.revealActiveInTree(p),
    scheduleTreeRefreshAfterCommand: () => tools._scheduleTreeRefreshAfterCommand(),
    registerTermLinks: (t) => tools._registerTermLinks(t),
  };
  const modelOk = (p: string | null | undefined): boolean => !!p && registry.ok(p);

  const preview = setupEditorPreview(session, {
    http,
    activeTab: () => activeTabPath.value,
    splitPreview: () => e.splitView.value && e.splitMode.value === "preview",
    save: (o) => saving.saveEditorContentOk(o),
  });
  const vis = setupEditorViewers(
    { openTabs, activeTabPath, settings, showEditor, features: ctx.features, monacoRef },
    { http, showToast },
    {
      url: sandboxUrl,
      closeTab: (p, ev, force) => tabs.closeTab(p, ev, force),
      openFile: (p, force) => tabs.openFile(p, force),
      setMtime: (p, mt) => disk._setBaseMtime(p, mt),
      canonical: (p) => l.canon(p),
    },
  );
  const registry = new ModelRegistry<Model>({
    monaco: () => {
      if (!window.monaco) throw new Error("Monaco not loaded");
      return window.monaco;
    },
    language: languageOf,
    write: (m, text) => {
      let written = false;
      try {
        written = replaceContent(m, text);
      } catch (err) {
        log.warn("[editor] model write failed:", err instanceof Error ? err.name : "error");
      }
      if (!written) showToast(withAdvice(t("editor:tabs.reload_failed")), "error");
    },
    editors: () => monacoRef,
  });
  const models = registry.table;
  const disk = setupEditorDisk(
    {
      openTabs,
      activeTabPath,
      isEditorDirty,
      isDiffView: e.isDiffView,
      diffBase: e.diffBase,
      readOnlyTabs: vis.readOnlyTabs,
      diskConflicts: e.diskConflicts,
      assistantStash: e.assistantStash,
      user,
      showEditor,
      models: registry,
      originalFileContent,
    },
    { showToast, http, openConfirm },
    {
      url: sandboxUrl,
      lineEndings: () => window.monaco?.editor.EndOfLineSequence ?? { LF: 0, CRLF: 1 },
      saveInProgress: (p) => saver.inProgress(p),
      streamActive: (p) => stream.isStreamActive(p),
      isModified: (p) => tabs._tabIsDirty(p),
      viewMode: (p) => vis._resolveFileViewMode(p),
      readText: readTextOrBinary,
      minimalEdit: (m, a, b) => applyEdit(m, a, b),
      closeTab: (p, ev, force) => tabs.closeTab(p, ev, force),
      openOffice: (p, o) => vis.officeOpen(p, o),
      openFile: (p, force) => tabs.openFile(p, force),
      applyReadOnly: () => vis._applyActiveReadOnly(),
      updateDiff: () => diff.updateDiffView(),
      refreshModified: () => tabs._scheduleDirtyRefresh(),
      refreshScm: (p) => diff._scheduleScmRefresh(p),
      compare: (p, text, base) => diff.showDiffForMessage(p, text, base),
      save: (o) => saving.saveEditorContent(o),
      relayout: () => page.robustLayout(),
      gitAutoRefresh: () => git._gitAutoRefresh(),
      loadQuota: () => fs.loadSandboxQuota(),
    },
  );

  // First display of the editor: disk polling and quota, Git status, interrupted restore reported.
  let quotaTimer: ReturnType<typeof setInterval> | null = null;
  let firstShow = false;
  watch(showEditor, (v) => {
    if (!v || firstShow) return;
    firstShow = true;
    disk._startMtimeChecks();
    if (quotaTimer) clearInterval(quotaTimer);
    quotaTimer = setInterval(() => {
      if (document.visibilityState === "visible" && showEditor.value) void fs.loadSandboxQuota();
    }, QUOTA_POLL_MS);
    void fs.loadSandboxQuota();
    git.gitBackgroundInit().catch((err: unknown) => log.warn("[editor] git background init failed:", err));
    fs.loadSnapshots()
      .then(() => {
        if (fs.restoreIncomplete.value) showToast(t("editor:snapshots.interrupted_toast"), "error");
      })
      .catch((err: unknown) => log.warn("[editor] snapshots startup check failed:", err));
  });

  const tabMemory = setupEditorTabMemory(
    {
      openTabs,
      activeTabPath,
      settings,
      user,
      showEditor,
      monacoRef,
      models,
      tabViewStates: e.tabViewStates,
      openTransientFail: e.openTransientFail,
    },
    {
      openFile: (p, force, o) => tabs.openFile(p, force, o),
      switchTab: (p) => tabs.switchTab(p),
      viewMode: (p) => vis._resolveFileViewMode(p),
      toast: (m, t) => showToast(m, t),
    },
  );
  const shortcutsHelp = setupEditorShortcutsHelp(settings);
  const recents = createRecentFiles(user);
  const quickOpen = setupEditorQuickOpen(
    {
      settings,
      sandboxFiles: e.sandboxFiles,
      recentFiles: recents.recentFiles,
      treeComplete: e.treeComplete,
    },
    {
      openFile: (p, force) => tabs.openFile(p, force),
      searchNames: async (q) => {
        const r = await http.request(
          sandboxUrl("search?mode=name&q=" + encodeURIComponent(q)),
          {},
          { schema: nameSearchSchema },
        );
        if (r.type === "ok") return r.value.items.map((i) => i.path);
        log.warnThrottled("editor:quick open search failed", "[editor] quick open search failed:", r.type);
        return [];
      },
    },
  );
  const terminal = setupEditorTerminal(
    session,
    { user, monacoRef },
    {
      http,
      showToast,
      handleSessionExpired: () => {
        void ctx.handleSessionExpired?.();
      },
    },
    {
      checkDiskSoon: (d) => disk.checkExternalModsSoon(d),
      links: (t) => l.registerTermLinks(t),
      afterCommand: () => l.scheduleTreeRefreshAfterCommand(),
    },
  );
  const git = setupEditorGit({ openTabs, models, originalFileContent, readOnlyTabs: vis.readOnlyTabs }, ctx, {
    openFile: (p, force) => tabs.openFile(p, force),
    reloadTab: (p) => reloadGitTab(p),
    checkDisk: () => disk.checkExternalModsSoon(0),
    loadSandboxFiles: () => fs.loadSandboxFiles(),
    _modelOk: (p) => modelOk(p),
    _tabIsDirty: (p) => tabs._tabIsDirty(p),
    showDiffForMessage: (p, prev) => diff.showDiffForMessage(p, prev),
    applyActiveReadOnly: () => vis._applyActiveReadOnly(),
    isViewerPath: (p) => vis.officeIsViewerPath(p),
  });
  const saver = new SaveService({
    read: (p) => saving.readSnapshot(p),
    write: (p, text, o) => saving._writeEditorContent(p, text, o),
    saved: () => undefined,
    due: async (p) => {
      if (p && tabs._tabIsDirty(p)) await saving.saveEditorContent({ silent: true, path: p });
    },
    onFailure: () => showToast(withAdvice(t("editor:save.autosave_failed")), "error"),
  });
  const fs = setupEditorSandboxFs(
    {
      sandboxFiles: e.sandboxFiles,
      treeComplete: e.treeComplete,
      sandboxQuota: e.sandboxQuota,
      isLoadingFiles: e.isLoadingFiles,
      sandboxSearch: e.sandboxSearch,
      sandboxSearchMode: e.sandboxSearchMode,
      sandboxSearchResults: e.sandboxSearchResults,
      isSearchingSandbox: e.isSearchingSandbox,
      sandboxFileInput: e.sandboxFileInput,
      sandboxFolderInput: e.sandboxFolderInput,
      showImportMenu: e.showImportMenu,
      openTabs,
      activeTabPath,
      editorFilePath: e.editorFilePath,
      models,
      originalFileContent,
      monacoRef,
      showHiddenFiles: e.showHiddenFiles,
    },
    ctx,
    {
      _sbUrl: sandboxUrl,
      openFile: (p, f) => tabs.openFile(p, f),
      closeTab: (p, _ev, force) => tabs.closeTab(p, null, force),
      _migrateModel: (a, b) => migrateModel(a, b),
      _gitAutoRefresh: () => git._gitAutoRefresh(),
      isSpecialPath: (p) => vis._resolveFileViewMode(p) !== "monaco",
      isPathDirty: (p) => openTabs.value.some((t) => t.path === p) && tabs._tabIsDirty(p),
      // Write outside /save: clean tab reloaded, modified tab = conflict reported.
      setBaseMtime: (p) => {
        if (!openTabs.value.some((t) => t.path === p) || !modelOk(p)) return;
        if (!tabs._tabIsDirty(p)) void disk._reloadFromDisk(p, { quiet: true });
        else setIn(e.diskConflicts, p, { mtime: null, missing: false });
      },
      onFilesReplaced: async (paths) => {
        for (const p of paths) {
          if (!openTabs.value.some((t) => t.path === p)) continue;
          if (modelOk(p) && !tabs._tabIsDirty(p)) await disk._reloadFromDisk(p, { quiet: true });
          else if (modelOk(p)) setIn(e.diskConflicts, p, { mtime: null, missing: false });
        }
      },
      onPathsMoved: (from, to) => followMove(from, to),
      beforeJump: () => tabs._pushNav(),
    },
  );
  const statusBar = setupEditorStatusBar(
    {
      settings,
      activeTabPath,
      splitView: e.splitView,
      activePane: e.activePane,
      showEditor,
      isEditorDirty,
      monacoRef,
      models,
      fileFormats: disk.fileFormats,
    },
    {
      modelOk,
      readOnly: (p) => vis._isReadOnlyTab(p),
      isDirty: (p) => tabs._tabIsDirty(p),
      refreshDirty: () => tabs._scheduleDirtyRefresh(),
      toast: (m) => showToast(m),
    },
  );
  const s: EditorServices = {
    registry,
    models,
    vis,
    disk,
    preview: preview,
    memory: tabMemory,
    terminal,
    fs,
    git,
    statusBar: statusBar,
    saveService: saver,
  };

  const tabs = setupEditorTabs(e, s, l, ctx, settings);
  const page = setupEditorLayout(e, () => ctx.showSidebar, {
    saveViewState: () => tabs._saveCurrentViewState(),
    restoreViewState: (p) => tabs._restoreViewStateFor(p),
    modelOk,
    model: (p) => models[p],
    prepareContainer: () => terminal._ensureSandboxContainerReady(),
    monacoConsumesEscape: (ev) => keys.monacoConsumesEscape(ev),
  });
  const split = setupEditorSplit(e, s, l, ctx);
  const saving = setupEditorSave(e, s, l, ctx, settings, () => terminal.invalidateContainer());
  const stream = setupEditorAssistantWrites(e, s, l, ctx, settings);
  const diff = setupEditorDiff(e, s, l, ctx, settings);
  const tools = setupEditorTools(e, s, l, ctx, settings, user);
  const ai = setupEditorFimAi(
    {
      monacoRef,
      fimLoading: e.fimLoading,
      fimGhostText: e.fimGhostText,
      editorCtxMenu: e.editorCtxMenu,
      activeTabPath,
      editorFilePath: e.editorFilePath,
    },
    ctx,
    {
      closeEditorCtxMenu: () => tools.closeEditorCtxMenu(),
      _getLang: languageOf,
      proposeEdit: (p) => diff.proposeAiEdit(p),
    },
  );
  const resizer = setupEditorResize(
    { terminalHeight: terminal.terminalHeight, explorerWidth: e.explorerWidth, settings, monacoRef },
    {
      fitAddon: () => {
        const st = terminal._activeTermState();
        return st ? st.fitAddon : null;
      },
    },
  );
  const { rescueDirtyBuffers, _maybeRestoreRescued } = setupEditorRescue(
    {
      user,
      openTabs,
      activeTabPath,
      isEditorDirty,
      fileShas: disk.fileShas,
      fileMtimes: disk.fileMtimes,
      fileFormats: disk.fileFormats,
      models: registry,
    },
    {
      isDirty: (p) => tabs._tabIsDirty(p),
      readOnly: (p) => vis._isReadOnlyTab(p),
      openFile: (p) => tabs.openFile(p, true, { quiet: true }),
      minimalEdit: (m, a, b) => applyEdit(m, a, b),
      setBase: (p, mt, sha) => disk._setBase(p, mt, sha),
      confirm: (title, text) => openConfirm(title, text, false, t("editor:rescue.restore")),
      refreshDirty: () => tabs._scheduleDirtyRefresh(),
      toast: (m, t) => showToast(m, t),
    },
  );
  const keys = setupEditorShortcuts(e, s, l, settings, {
    reopenLast: () => tabMemory.reopenLastClosed(),
    toggleTerminal: () => terminal.toggleTerminal(),
    saveAll: () => saving.saveAllTabs(),
    navBack: () => tabs.navBack(),
    navForward: () => tabs.navForward(),
  });

  /** Model of a rename moved to the new path; view state and content kept. */
  function migrateModel(old: string, next: string): void {
    const m = models[old];
    if (!m || !modelOk(old)) return;
    const content = m.getValue();
    const ed = monacoRef.instance;
    const active = !!ed && ed.getModel() === m;
    let view: ReturnType<NonNullable<typeof ed>["saveViewState"]> = null;
    if (ed && active) {
      try {
        view = ed.saveViewState();
      } catch {
        view = null;
      }
    }
    registry.dispose(old);
    const fresh = registry.ensure(next, content, languageOf(next));
    const vs = e.tabViewStates[old];
    if (vs) {
      e.tabViewStates[next] = vs;
      delete e.tabViewStates[old];
    }
    if (active && monacoRef.instance) {
      try {
        monacoRef.instance.setModel(fresh);
        if (view) monacoRef.instance.restoreViewState(view);
      } catch (err) {
        log.debug("[editor] editor already disposed:", err);
      }
    }
  }

  /** Rename or move: all path-indexed state follows the file (disk base, conflicts, right pane). */
  function followMove(from: string, to: string): void {
    const target = (k: string): string | null =>
      k === from ? to : k.startsWith(from + "/") ? to + k.substring(from.length) : null;
    const moveKeys = <T>(obj: Record<string, T>): void => {
      for (const k of Object.keys(obj)) {
        const nk = target(k);
        const v = obj[k];
        if (nk && v !== undefined) {
          obj[nk] = v;
          delete obj[k];
        }
      }
    };
    moveKeys(disk._handledDiskMtime);
    moveKeys(disk.fileShas);
    moveKeys(disk.fileFormats);
    if (e.splitTabPath.value) {
      const newSplit = target(e.splitTabPath.value);
      if (newSplit) e.splitTabPath.value = newSplit;
    }
    const mtimes = { ...disk.fileMtimes.value };
    moveKeys(mtimes);
    disk.fileMtimes.value = mtimes;
    const conflicts = { ...e.diskConflicts.value };
    moveKeys(conflicts);
    e.diskConflicts.value = conflicts;
    const copies = { ...e.assistantStash.value };
    moveKeys(copies);
    e.assistantStash.value = copies;
    for (const k of Array.from(vis.readOnlyTabs.value)) {
      const nk = target(k);
      if (nk) {
        vis.readOnlyTabs.value.delete(k);
        vis.readOnlyTabs.value.add(nk);
      }
    }
  }

  /** After a Git operation: a clean tab reloads from disk without changing the active tab. */
  async function reloadGitTab(path: string): Promise<boolean> {
    if (tabs._tabIsDirty(path)) return false;
    const frozen = vis.readOnlyTabs.value.has(path);
    if (activeTabPath.value === path && (frozen || !modelOk(path))) {
      await tabs.openFile(path, true);
      return true;
    }
    if (!modelOk(path)) return false;
    if (frozen) {
      registry.dispose(path);
      vis.readOnlyTabs.value.delete(path);
      delete originalFileContent[path];
      return true;
    }
    return disk._reloadFromDisk(path, { quiet: true });
  }

  // Layout restored (explorer, terminal, split view), remembered on each change.
  e.explorerWidth.value = clamp(layout["explorerWidth"], 140, 640, 224);
  terminal.terminalHeight.value = clamp(layout["terminalHeight"], 90, 900, 250);
  e.splitRatio.value = clamp(layout["splitRatio"], 15, 85, 50);
  let layoutTimer: ReturnType<typeof setTimeout> | undefined;
  watch([e.explorerWidth, terminal.terminalHeight, e.splitRatio], () => {
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => {
      try {
        localStorage.setItem(
          LAYOUT_KEY,
          JSON.stringify({
            explorerWidth: e.explorerWidth.value,
            terminalHeight: terminal.terminalHeight.value,
            splitRatio: e.splitRatio.value,
          }),
        );
      } catch (err) {
        log.debug("[editor] layout memory not persisted:", err);
      }
    }, 400);
  });

  const editorStylesheet = refs.editorStylesheet ?? ref("");
  const editorUi = computed(() => displayedUi(settings.value, editorStylesheet.value));

  /** Applies the Monaco and terminal theme per the UI and the "Dark theme" setting. */
  function applyTheme(): void {
    const dark = settings.value?.editor_dark_mode !== false;
    const monaco = window.monaco;
    try {
      if (editorUi.value === "classic") {
        terminal.applyTerminalTheme(null);
        monaco?.editor.setTheme(dark ? "vs-dark" : "vs");
        return;
      }
      const root = document.querySelector("[data-editor-root]");
      if (!root) return;
      if (monaco) terminal.applyTerminalTheme(applyElpisTheme(monaco, root, dark));
      else {
        const { j, dark: surface } = tokensOf(root, dark);
        terminal.applyTerminalTheme(themeTerminal(j, surface));
      }
    } catch (err) {
      log.debug("[editor] terminal theme skipped:", err);
    }
  }

  let editors: Editors<
    NonNullable<typeof monacoRef.instance>,
    NonNullable<typeof monacoRef.diff>,
    Model
  > | null = null;
  let imageQueued = false;

  /** Monaco; on its first load, its evaluation, its languages and the editors that follow are a task each: a press or a key gets through in between. */
  async function readyMonaco(): Promise<Monaco> {
    if (window.monaco) return window.monaco;
    const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
    const monaco = await loadMonaco();
    await pause();
    registerRobotFramework(monaco);
    await pause();
    return monaco;
  }

  const panelSlid = (): Promise<void> => slideEnd(document.querySelector("[data-editor-root]"));

  /** Creates the editors once (concurrent calls shared), the panel in place: their work would take frames from its slide. Loads the Monaco module on the first call, a later call tries again after a failure. */
  async function initMonaco(): Promise<void> {
    await panelSlid();
    if (monacoRef.instance) return;
    const create = (monaco: Monaco): void => {
      const el = document.getElementById("monaco-editor");
      if (!el) throw new Error("no editor on the page");
      registerRobotFramework(monaco);
      const blurSave = (): boolean => settings.value?.editor_auto_save === "on_blur";
      editors = createEditors(
        monaco,
        {
          main: el,
          diff: document.getElementById("monaco-diff-editor"),
          right: document.getElementById("monaco-editor-2"),
        },
        settings.value,
        {
          cursor: () => statusBar._updateStatusFromEditor(),
          mainContent() {
            const p = activeTabPath.value;
            if (!stream.isStreamActive(p)) {
              isEditorDirty.value = true;
              saving._scheduleAutoSave();
              preview._schedulePreviewLive();
              tabs._scheduleDirtyRefresh();
            }
            if (p && /\.pyi?$/i.test(p)) saving.scheduleLint(p);
            if (p) diff._scheduleScmRefresh(p);
            split._scheduleRenderPane();
          },
          selection: () => statusBar._updateStatusExtras(),
          modelChange() {
            statusBar._updateStatusExtras();
            statusBar._refreshProblems();
          },
          modelOptions: () => statusBar._updateStatusExtras(),
          complete: () => void ai.editorCtxComplete(),
          mainBlur() {
            const p = activeTabPath.value;
            if (blurSave() && p && tabs._tabIsDirty(p))
              void saving.saveEditorContent({ silent: true, path: p });
          },
          menu: (ev) => tools._openEditorCtxMenu(ev),
          leftFocus() {
            e.activePane.value = "left";
          },
          rightFocus() {
            e.activePane.value = "right";
          },
          rightContent() {
            const p = e.splitTabPath.value;
            if (p && !stream.isStreamActive(p)) {
              if (p === activeTabPath.value) isEditorDirty.value = true;
              saving._scheduleAutoSaveRight();
              tabs._scheduleDirtyRefresh();
            }
          },
          rightBlur() {
            const p = e.splitTabPath.value;
            if (blurSave() && p && tabs._tabIsDirty(p))
              void saving.saveEditorContent({ silent: true, path: p });
          },
          // The window shortcut saved the active pane: the other file stays, shown in split view and modified.
          saveOther() {
            const p = e.splitTabPath.value;
            const shown = e.splitView.value && e.splitMode.value === "code";
            if (
              p &&
              shown &&
              e.activePane.value !== "right" &&
              p !== activeTabPath.value &&
              tabs._tabIsDirty(p)
            )
              void saving.saveEditorContent({ path: p });
          },
          resize() {
            // No layout per frame during the opening animation (jank).
            if (showEditor.value && settings.value.enable_editor && !page.opening() && !imageQueued) {
              imageQueued = true;
              requestAnimationFrame(() => {
                imageQueued = false;
                page._forceLayout();
              });
            }
          },
          problems: () => statusBar._refreshProblems(),
          formatPython: (m) => saving._formatPython(m),
        },
      );
      monacoRef.instance = editors.instance;
      if (editorUi.value !== "classic") applyTheme();
      page._bindFullscreenEsc();
      setTimeout(() => {
        void _maybeRestoreRescued();
      }, 0);
    };
    monacoRef.initPromise ??= readyMonaco()
      .then(create)
      .catch((err: unknown) => {
        log.warn("[editor] Monaco not started, tried again at the next opening:", err);
        monacoRef.initPromise = null;
      });
    return monacoRef.initPromise;
  }

  /** Releases the editors, whose elements leave the page or no longer serve: the next opening creates new ones. */
  function releaseEditors(): void {
    editors?.dispose();
    editors = null;
    Object.assign(monacoRef, {
      instance: null,
      instance2: null,
      diff: null,
      initPromise: null,
      originalModel: null,
    });
  }

  /** Releases editors, models, terminals, streams, timers and polls (session end, editor disabled). */
  async function disposeAll(): Promise<void> {
    await terminal._destroyAllTerminals();
    terminal.showTerminal.value = false;
    vis._resetViewersState();
    e.editorFullscreen.value = false;
    e.splitView.value = false;
    e.splitTabPath.value = null;
    e.activePane.value = "left";
    stream.disposeStream();
    e.isTypingEffect.value = false;
    isEditorDirty.value = false;
    registry.disposeAll();
    releaseEditors();
    e.pathsNeedingReload.clear();
    for (const k of Object.keys(originalFileContent)) delete originalFileContent[k];
    for (const k of Object.keys(e.tabViewStates)) delete e.tabViewStates[k];
    saving.disposeSaving();
    disk._stopMtimeChecks();
    tabMemory.disposeMemory();
    saver.cancelDelays();
    if (quotaTimer) {
      clearInterval(quotaTimer);
      quotaTimer = null;
    }
    firstShow = false;
    page.disposeLayout();
  }

  /** "Editor" button: opens (tree loaded, Monaco created, active tab reattached) or closes the panel. */
  async function toggleEditor(): Promise<void> {
    if (!settings.value.enable_editor) return;
    showEditor.value = !showEditor.value;
    if (!showEditor.value) return;
    void fs.loadSandboxFiles();
    await panelSlid();
    // Closed before it was there: nothing to start.
    if (!showEditor.value) return;
    await initMonaco();
    if (!showEditor.value) return;
    const p = activeTabPath.value;
    if (!p) {
      page._smoothOpenLayout();
      return;
    }
    const reread = !modelOk(p) || e.pathsNeedingReload.has(p);
    e.pathsNeedingReload.delete(p);
    if (reread) {
      registry.dispose(p);
      await tabs.openFile(p, true);
      return;
    }
    try {
      const m = models[p];
      if (m) monacoRef.instance?.setModel(m);
    } catch (err) {
      log.debug("[editor] editor already disposed:", err);
    }
    tabs._restoreViewStateFor(p);
    page._smoothOpenLayout();
  }

  /** Session-end cleanup, signed out or expired: editors, Git state (credentials prefilled), terminals, viewers. */
  function resetOnLogout(): void {
    releaseEditors();
    try {
      git.resetOnLogout();
    } catch (err) {
      log.warn("[editor] git logout cleanup failed:", err);
    }
    terminal
      ._destroyAllTerminals()
      .catch((err: unknown) => log.warn("[editor] terminal cleanup failed:", err));
    vis._resetViewersState();
  }

  // Browser tab closing: tab memory written, warning if unsaved work remains.
  window.addEventListener("beforeunload", (ev) => {
    tabMemory.writeBeforeClose();
    const work =
      openTabs.value.some((t) => tabs._tabIsDirty(t.path)) ||
      Object.keys(e.assistantStash.value || {}).length > 0;
    if (work) {
      ev.preventDefault();
      ev.returnValue = "";
    }
  });

  // Editor disabled live: modifications set aside, everything released (recreated at the next opening).
  watch(
    () => settings.value?.enable_editor,
    async (active, prev) => {
      if (prev === undefined || active) return;
      try {
        tabs._saveCurrentViewState();
      } catch (err) {
        log.debug("[editor] view state not saved:", err);
      }
      const kept = rescueDirtyBuffers().saved;
      if (kept) showToast(t("editor:rescue.set_aside", { count: kept }), "info");
      showEditor.value = false;
      try {
        await disposeAll();
      } catch (err) {
        log.warn("[editor] partial editor disposal:", err);
      }
    },
  );

  // Editor hidden: its theme waits for the next display (redefining Monaco's restyles the whole page).
  let themeLate = false;
  function followTheme(): void {
    if (showEditor.value) applyTheme();
    else themeLate = true;
  }
  watch(showEditor, (v) => {
    if (!v || !themeLate) return;
    themeLate = false;
    applyTheme();
  });
  // Editor theme live (global to Monaco): vs / vs-dark in classic, page-theme tokens elsewhere.
  watch(
    () => [settings.value?.editor_dark_mode, editorUi.value] as const,
    (_v, prev) => {
      if (prev === undefined) return;
      void nextTick(followTheme);
    },
  );
  // Skin sheet: linked when the editor follows the skin, then the theme recomputed from its tokens.
  watch(
    () => (editorUi.value === "skin" ? editorStylesheet.value : ""),
    (url) => {
      void loadEditorSheet(url).then(() => nextTick(followTheme));
    },
    { immediate: true },
  );
  // Page theme or dark mode changed (body classes): the skin-linked editor follows.
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
    const observer = new MutationObserver(() => {
      if (editorUi.value !== "classic") followTheme();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    onScopeDispose(() => observer.disconnect());
  }

  // Preferences live (font, tabs, word wrap, minimap, numbers) without recreating the editors.
  watch(
    () => {
      const r = settings.value || {};
      return [
        r.editor_font_size,
        r.editor_font_family,
        r.editor_tab_size,
        r.editor_insert_spaces,
        r.editor_word_wrap,
        r.editor_minimap,
        r.editor_line_numbers,
        r.ui_motion,
      ].join("|");
    },
    (_cur, prev) => {
      if (prev === undefined || !window.monaco || !editors) return;
      editors.applyPreferences(settings.value);
      try {
        for (const m of window.monaco.editor.getModels()) statusBar._detectIndentation(m);
      } catch (err) {
        log.debug("[editor] indentation detection skipped:", err);
      }
      statusBar._updateStatusExtras();
      editors.relayout();
    },
  );

  return {
    showEditor,
    editorUi,
    editorStylesheet,
    showExplorer: e.showExplorer,
    explorerWidth: e.explorerWidth,
    sandboxFiles: e.sandboxFiles,
    sandboxQuota: e.sandboxQuota,
    isLoadingFiles: e.isLoadingFiles,
    showHiddenFiles: e.showHiddenFiles,
    fileInput: e.fileInput,
    openTabs,
    activeTabPath,
    isEditorDirty,
    isTypingEffect: e.isTypingEffect,
    editorFilePath: e.editorFilePath,
    isDiffView: e.isDiffView,
    editorMode: e.editorMode,
    previewPath: preview.previewPath,
    previewKey: preview.previewKey,
    previewSource: preview.previewSource,
    previewPort: preview.previewPort,
    previewServerPath: preview.previewServerPath,
    previewSrc: preview.previewSrc,
    previewServerUrl: preview.previewServerUrl,
    previewServerHostWarn: preview.previewServerHostWarn,
    commitPreviewServerUrl: preview.commitPreviewServerUrl,
    reloadPreview: preview.reloadPreview,
    sandboxSearch: e.sandboxSearch,
    sandboxSearchMode: e.sandboxSearchMode,
    sandboxSearchResults: e.sandboxSearchResults,
    isSearchingSandbox: e.isSearchingSandbox,
    filteredFilesList: fs.filteredFilesList,
    sandboxFileInput: e.sandboxFileInput,
    sandboxFolderInput: e.sandboxFolderInput,
    showImportMenu: e.showImportMenu,
    monacoRef,
    models,
    initMonaco,
    editorHasTabs: tabMemory.hasTabs,
    toggleEditor,
    openFile: tabs.openFile,
    refreshPreview: preview.refreshPreview,
    updateDiffView: diff.updateDiffView,
    toggleDiffMode: diff.toggleDiffMode,
    switchTab: tabs.switchTab,
    closeTab: tabs.closeTab,
    saveEditorContent: saving.saveEditorContent,
    lintCurrentFile: saving.lintCurrentFile,
    capturePreWrite: stream.capturePreWrite,
    showDiffForMessage: diff.showDiffForMessage,
    showToolDiff: diff.showToolDiff,
    robustLayout: page.robustLayout,
    disposeAll,
    updateEditor: stream.updateEditor,
    checkExternalModsSoon: disk.checkExternalModsSoon,
    rescueDirtyBuffers,
    historySession: saving.historySession,
    historyEntries: saving.historyEntries,
    historyLoading: saving.historyLoading,
    historySource: saving.historySource,
    loadHistorySession: saving.loadHistorySession,
    openHistoryPanel: saving.openHistoryPanel,
    toggleHistoryFile: saving.toggleHistoryFile,
    historyCompare: saving.historyCompare,
    historyRestore: saving.historyRestore,
    historyTime: saving.historyTime,
    toggleOriginalDiff: saving.toggleOriginalDiff,
    streamOpenForWrite: stream.streamOpenForWrite,
    streamLocateEdit: stream.streamLocateEdit,
    streamWriteChunk: stream.streamWriteChunk,
    streamFinalize: stream.streamFinalize,
    isStreamActive: stream.isStreamActive,
    getStreamPreSnapshot: stream.getStreamPreSnapshot,
    loadSandboxFiles: fs.loadSandboxFiles,
    treeTruncated: fs.treeTruncated,
    toggleHiddenFiles: fs.toggleHiddenFiles,
    loadSandboxQuota: fs.loadSandboxQuota,
    scheduleQuotaRefresh: fs.scheduleQuotaRefresh,
    downloadFile: fs.downloadFile,
    createFolder: fs.createFolder,
    createFile: fs.createFile,
    openFileAtLine: fs.openFileAtLine,
    renameItem: fs.renameItem,
    deleteFile: fs.deleteFile,
    moveItem: fs.moveItem,
    triggerSandboxImport: fs.triggerSandboxImport,
    handleSandboxImport: fs.handleSandboxImport,
    snapshots: fs.snapshots,
    snapshotsMax: fs.snapshotsMax,
    snapshotBusy: fs.snapshotBusy,
    snapshotProgress: fs.snapshotProgress,
    showSnapshotPanel: fs.showSnapshotPanel,
    snapshotName: fs.snapshotName,
    loadSnapshots: fs.loadSnapshots,
    createSnapshot: fs.createSnapshot,
    restoreSnapshot: fs.restoreSnapshot,
    deleteSnapshot: fs.deleteSnapshot,
    toggleSnapshotPanel: fs.toggleSnapshotPanel,
    restoreIncomplete: fs.restoreIncomplete,
    dismissRestoreIncomplete: fs.dismissRestoreIncomplete,
    restoreIncompleteWhen: fs.restoreIncompleteWhen,
    fimLoading: e.fimLoading,
    fimGhostText: e.fimGhostText,
    editorCtxMenu: e.editorCtxMenu,
    closeEditorCtxMenu: tools.closeEditorCtxMenu,
    editorCtxComplete: ai.editorCtxComplete,
    editorCtxRunAI: ai.editorCtxRunAI,
    editorCtxToggleComment: tools.editorCtxToggleComment,
    editorCtxFormatDoc: tools.editorCtxFormatDoc,
    editorCtxCopy: tools.editorCtxCopy,
    editorCtxGoToDef: tools.editorCtxGoToDef,
    editorCtxFindRefs: tools.editorCtxFindRefs,
    editorCtxRename: tools.editorCtxRename,
    showTerminal: terminal.showTerminal,
    terminalHeight: terminal.terminalHeight,
    terminalInitOverlay: terminal.terminalInitOverlay,
    dismissTerminalInitOverlay: terminal.dismissTerminalInitOverlay,
    toggleTerminal: terminal.toggleTerminal,
    terminalResizeStart: resizer.terminalResizeStart,
    termSessions: terminal.termSessions,
    termActiveSid: terminal.termActiveSid,
    termMaxSessions: terminal.termMaxSessions,
    termMultiSession: terminal.termMultiSession,
    termRenamingSid: terminal.termRenamingSid,
    termRenameValue: terminal.termRenameValue,
    termSessionStatus: terminal.termSessionStatus,
    termSessionState: terminal.termSessionState,
    termSessionTitle: terminal.termSessionTitle,
    termNewSession: terminal.termNewSession,
    termCloseSession: terminal.termCloseSession,
    termSwitchTo: terminal.termSwitchTo,
    termStartRename: terminal.termStartRename,
    termCommitRename: terminal.termCommitRename,
    termCancelRename: terminal.termCancelRename,
    editorSplitStart: resizer.editorSplitStart,
    explorerResizeStart: resizer.explorerResizeStart,
    mdPreview: e.mdPreview,
    isCurrentFileMd: split.isCurrentFileMd,
    svgPreview: e.svgPreview,
    isCurrentFileSvg: split.isCurrentFileSvg,
    toggleSvgPreview: split.toggleSvgPreview,
    editorFullscreen: e.editorFullscreen,
    toggleEditorFullscreen: page.toggleEditorFullscreen,
    exitEditorFullscreen: page.exitEditorFullscreen,
    showEscapeHint: e.showEscapeHint,
    showEditorMore: e.showEditorMore,
    splitView: e.splitView,
    splitTabPath: e.splitTabPath,
    activePane: e.activePane,
    splitRatio: e.splitRatio,
    splitMode: e.splitMode,
    toggleSplit: split.toggleSplit,
    enterSplit: split.enterSplit,
    exitSplit: split.exitSplit,
    setSplitFile: split.setSplitFile,
    toggleSplitPreview: split.toggleSplitPreview,
    enterSplitPreview: split.enterSplitPreview,
    previewLive: preview.previewLive,
    togglePreviewLive: preview.togglePreviewLive,
    openPreviewInNewTab: preview.openPreviewInNewTab,
    onTabActivate: split.onTabActivate,
    openInSplit: split.openInSplit,
    splitResizeStart: split.splitResizeStart,
    revealFolderInTree: tools.revealFolderInTree,
    breadcrumbSegments: e.breadcrumbSegments,
    explorerTab: git.explorerTab,
    gitRepos: git.gitRepos,
    gitCurrentRepo: git.gitCurrentRepo,
    showGitRepoMenu: git.showGitRepoMenu,
    showExplorerMenu: git.showExplorerMenu,
    gitStatus: git.gitStatus,
    gitBranches: git.gitBranches,
    gitCommitMsg: git.gitCommitMsg,
    gitLoading: git.gitLoading,
    gitError: git.gitError,
    showGitCloneModal: git.showGitCloneModal,
    gitCloneForm: git.gitCloneForm,
    gitCloneCreds: git.gitCloneCreds,
    showGitBranchMenu: git.showGitBranchMenu,
    gitCloneConnectorId: git.gitCloneConnectorId,
    gitCloneRepos: git.gitCloneRepos,
    gitCloneReposLoading: git.gitCloneReposLoading,
    gitCloneReposError: git.gitCloneReposError,
    gitCloneRepoFilter: git.gitCloneRepoFilter,
    gitFilteredCloneRepos: git.gitFilteredCloneRepos,
    gitOpenCloneModal: git.gitOpenCloneModal,
    gitLoadConnectorRepos: git.gitLoadConnectorRepos,
    gitPickRepo: git.gitPickRepo,
    showGitRemoteModal: git.showGitRemoteModal,
    gitRemoteForm: git.gitRemoteForm,
    gitInitForm: git.gitInitForm,
    showGitMoreMenu: git.showGitMoreMenu,
    showGitMergeModal: git.showGitMergeModal,
    gitMergePreview: git.gitMergePreview,
    gitMergeBranch: git.gitMergeBranch,
    showGitPushAuth: git.showGitPushAuth,
    gitCredShowPwd: git.gitCredShowPwd,
    gitPushAfterAuth: git.gitPushAfterAuth,
    gitOpenMergeModal: git.gitOpenMergeModal,
    gitLoadMergePreview: git.gitLoadMergePreview,
    gitExecuteMerge: git.gitExecuteMerge,
    gitMergeAbort: git.gitMergeAbort,
    gitMergeResolve: git.gitMergeResolve,
    gitTree: git.gitTree,
    gitLog: git.gitLog,
    gitDiffData: git.gitDiffData,
    gitCredUser: git.gitCredUser,
    gitCredToken: git.gitCredToken,
    gitSectionOpen: git.gitSectionOpen,
    gitOpenTab: git.gitOpenTab,
    gitSelectRepo: git.gitSelectRepo,
    gitLoadRepos: git.gitLoadRepos,
    gitRefresh: git.gitRefresh,
    gitLoadBranches: git.gitLoadBranches,
    gitLoadTree: git.gitLoadTree,
    gitLoadLog: git.gitLoadLog,
    gitOpenRepoFile: git.gitOpenRepoFile,
    gitViewCommitDiff: git.gitViewCommitDiff,
    gitShowFileDiff: git.gitShowFileDiff,
    gitRestoreCommit: git.gitRestoreCommit,
    gitRevertLast: git.gitRevertLast,
    gitInit: git.gitInit,
    gitClone: git.gitClone,
    gitStage: git.gitStage,
    gitUnstage: git.gitUnstage,
    gitDiscard: git.gitDiscard,
    gitCommit: git.gitCommit,
    gitPush: git.gitPush,
    gitPull: git.gitPull,
    gitFetch: git.gitFetch,
    gitCheckout: git.gitCheckout,
    gitCreateBranch: git.gitCreateBranch,
    gitPromptMerge: git.gitPromptMerge,
    gitRebase: git.gitRebase,
    gitPromptRebase: git.gitPromptRebase,
    gitStash: git.gitStash,
    gitSetRemote: git.gitSetRemote,
    _getLang: languageOf,
    quickOpenVisible: quickOpen.quickOpenVisible,
    quickOpenQuery: quickOpen.quickOpenQuery,
    quickOpenSelectedIdx: quickOpen.quickOpenSelectedIdx,
    quickOpenResults: quickOpen.quickOpenResults,
    openQuickOpen: quickOpen.openQuickOpen,
    closeQuickOpen: quickOpen.closeQuickOpen,
    quickOpenSelect: quickOpen.quickOpenSelect,
    quickOpenKeyDown: quickOpen.quickOpenKeyDown,
    statusCursor: statusBar.statusCursor,
    statusLineCount: statusBar.statusLineCount,
    statusLanguage: statusBar.statusLanguage,
    statusIndent: statusBar.statusIndent,
    tabCtxMenu: e.tabCtxMenu,
    openTabCtxMenu: tabs.openTabCtxMenu,
    closeTabCtxMenu: tabs.closeTabCtxMenu,
    closeOtherTabs: tabs.closeOtherTabs,
    closeTabsToRight: tabs.closeTabsToRight,
    closeAllTabs: tabs.closeAllTabs,
    copyTabPath: tabs.copyTabPath,
    reopenLastClosed: tabMemory.reopenLastClosed,
    dirtyTabs: e.dirtyTabs,
    tabStripRef: e.tabStripRef,
    hiddenTabsCount: e.hiddenTabsCount,
    showTabsOverflow: e.showTabsOverflow,
    updateHiddenTabs: tabs.updateHiddenTabs,
    pickTabFromOverflow: tabs.pickTabFromOverflow,
    scrollTabIntoView: tabs.scrollTabIntoView,
    shortcutsModalVisible: shortcutsHelp.shortcutsModalVisible,
    shortcutGroups: shortcutsHelp.shortcutGroups,
    openShortcutsModal: shortcutsHelp.openShortcutsModal,
    closeShortcutsModal: shortcutsHelp.closeShortcutsModal,
    activeFileViewMode: vis.activeFileViewMode,
    imageViewerPath: vis.imageViewerPath,
    hexViewerData: vis.hexViewerData,
    hexViewerLines: vis.hexViewerLines,
    hexViewerLoading: vis.hexViewerLoading,
    readOnlyTabs: vis.readOnlyTabs,
    activeIsViewer: vis.activeIsViewer,
    officeActive: vis.officeActive,
    officeNow: vis.officeNow,
    officeSetView: vis.officeSetView,
    officeReload: vis.officeReload,
    officeUseText: vis.officeUseText,
    officeFetchChunk: vis.officeFetchChunk,
    officeIsViewerPath: vis.officeIsViewerPath,
    editorRefreshViewer: vis.editorRefreshViewer,
    resetOnLogout,
    diskConflicts: e.diskConflicts,
    assistantStash: e.assistantStash,
    activeBanner: disk.activeBanner,
    conflictReload: disk.conflictReload,
    conflictCompare: disk.conflictCompare,
    conflictOverwrite: disk.conflictOverwrite,
    conflictDismiss: disk.conflictDismiss,
    stashRestore: disk.stashRestore,
    stashCompare: disk.stashCompare,
    stashDismiss: disk.stashDismiss,
    saveAllTabs: saving.saveAllTabs,
    revealActiveInTree: tools.revealActiveInTree,
    collapseAllFolders: tools.collapseAllFolders,
    explorerMultiCount: tools.explorerMultiCount,
    duplicateItem: fs.duplicateItem,
    togglePinTab: tabs.togglePinTab,
    tabIsPinned: tabs.tabIsPinned,
    reorderTabs: tabs.reorderTabs,
    tabIcon: tabs.tabIcon,
    tabHints: tabs.tabHints,
    navBack: tabs.navBack,
    navForward: tabs.navForward,
    recentFiles: recents.recentFiles,
    quickOpenRecent: quickOpen.quickOpenRecent,
    searchCase: fs.searchCase,
    searchRegex: fs.searchRegex,
    searchGlob: fs.searchGlob,
    searchTruncated: fs.searchTruncated,
    searchError: fs.searchError,
    searchResultGroups: fs.searchResultGroups,
    showReplace: fs.showReplace,
    replaceText: fs.replaceText,
    replacePreview: fs.replacePreview,
    replaceBusy: fs.replaceBusy,
    replaceSelectedCount: fs.replaceSelectedCount,
    previewReplace: fs.previewReplace,
    applyReplace: fs.applyReplace,
    diffBase: e.diffBase,
    statusBranch: diff.statusBranch,
    activeInRepo: diff.activeInRepo,
    gitOpenChange: diff.gitOpenChange,
    gitResolveFile: git.gitResolveFile,
    gitSuggestCommitMessage: git.gitSuggestCommitMessage,
    gitCommitSuggesting: git.gitCommitSuggesting,
    statusEol: statusBar.statusEol,
    statusEncoding: statusBar.statusEncoding,
    statusEolMixed: statusBar.statusEolMixed,
    toggleEol: statusBar.toggleEol,
    statusSelection: statusBar.statusSelection,
    activeProblems: statusBar.activeProblems,
    problemCounts: statusBar.problemCounts,
    showProblems: statusBar.showProblems,
    goToProblem: statusBar.goToProblem,
    renderPaneKind: split.renderPaneKind,
    renderPaneSource: split.renderPaneSource,
    toggleSplitRender: split.toggleSplitRender,
    renderSvgSafe: split.renderSvgSafe,
    imageZoom: split.imageZoom,
    imageZoomLabel: split.imageZoomLabel,
    imageStyle: split.imageStyle,
    imageZoomBy: split.imageZoomBy,
    imageZoomSet: split.imageZoomSet,
    onImageLoad: split.onImageLoad,
    onImageWheel: split.onImageWheel,
    runActiveFile: tools.runActiveFile,
    canRunActive: tools.canRunActive,
    openTerminalHere: tools.openTerminalHere,
    askChatAboutSelection: tools.askChatAboutSelection,
    attachToChat: tools.attachToChat,
    openPathFromChat: tools.openPathFromChat,
    aiProposal: diff.aiProposal,
    acceptAiProposal: diff.acceptAiProposal,
    rejectAiProposal: diff.rejectAiProposal,
    monacoConsumesEscape: keys.monacoConsumesEscape,
  };
}

export type EditorSurface = ReturnType<typeof setupEditor>;
