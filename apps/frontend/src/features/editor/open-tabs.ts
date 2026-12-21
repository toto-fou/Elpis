// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/open-tabs.ts — editor tabs: opening (text, viewers, .docx), switching, closing (modifications and backup copy protected), per-tab view states, tab menu, overflow, Alt+←/→ navigation. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, nextTick, watch } from "vue";
import type { Ref } from "vue";

import { isViewerMode } from "../../utils/office-model";
import { applyEdit, replaceContent } from "./model-writing";
import type { EditorContext, EditorState } from "./state";
import { setIn } from "./state";
import type { EditorSettings } from "./instances";
import { languageOf } from "./languages";
import { readTextOrBinary } from "./reading";
import type { EditorLinks, OpenOptions, EditorServices } from "./links";
import { fileMeta } from "./file-meta";
import { togglePin, homonymHints, positionMenu } from "./tabs";
import type { FileMeta, EditorTab } from "./tabs";
import { reportFailure, withAdvice } from "./failure";
import { docxSchema } from "./sandbox-schemas";

interface Position {
  path: string;
  line: number;
  col: number;
}

const sandboxUrl = (endpoint: string): string => "/api/sandbox/" + endpoint;

/** Copy outside a secure context (HTTP on a LAN IP): `navigator.clipboard` is absent there. */
function copyFallback(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (err) {
    log.debug("[editor] clipboard fallback failed:", err);
    return false;
  }
}

export function setupEditorTabs(
  e: EditorState,
  s: EditorServices,
  l: EditorLinks,
  ctx: EditorContext,
  settings: Ref<EditorSettings>,
) {
  const { monacoRef, openTabs, activeTabPath, originalFileContent, tabViewStates } = e;
  const { registry, models, vis, disk } = s;
  const { showToast, http, openConfirm } = ctx;

  const modelOk = (p: string | null | undefined): boolean => !!p && registry.ok(p);

  // View states (scroll, cursor, selection, folds) per tab, in memory only.
  function _saveCurrentViewState(): void {
    const ed = monacoRef.instance;
    const path = activeTabPath.value;
    if (!ed || !path) return;
    const cur = ed.getModel();
    if (!cur || cur.isDisposed() || cur !== models[path]) return;
    if (e.writeStreams[path]?.active) return;
    try {
      const vs = ed.saveViewState();
      if (vs) tabViewStates[path] = vs;
    } catch (err) {
      log.debug("[editor] view state not saved:", err);
    }
  }

  function _restoreViewStateFor(path: string): boolean {
    const ed = monacoRef.instance;
    if (!ed || !path) return false;
    const vs = tabViewStates[path];
    if (!vs) {
      // Tab restored at startup: remembered cursor and scroll.
      const pos = s.memory._pendingPositions[path];
      if (!pos) return false;
      delete s.memory._pendingPositions[path];
      try {
        const m = ed.getModel();
        const line = Math.min(Math.max(1, pos.line), m ? m.getLineCount() : pos.line);
        ed.setPosition({ lineNumber: line, column: Math.max(1, pos.col || 1) });
        if (pos.top) ed.setScrollTop(pos.top);
        else ed.revealLineInCenter(line);
        return true;
      } catch (err) {
        log.debug("[editor] view state not restored:", err);
        return false;
      }
    }
    try {
      ed.restoreViewState(vs);
      return true;
    } catch (err) {
      log.debug("[editor] view state not restored:", err);
      return false;
    }
  }

  function _clearViewStateFor(path: string): void {
    if (path && tabViewStates[path]) delete tabViewStates[path];
  }

  /** Modified tab: model content differs from the last known disk content. */
  function _tabIsDirty(path: string | null | undefined): boolean {
    if (!path || !modelOk(path)) return false;
    try {
      const original = originalFileContent[path];
      return original !== undefined && models[path]?.getValue() !== original;
    } catch (err) {
      log.debug("[editor] dirty check on disposed model:", err);
      return false;
    }
  }

  // "Unsaved" dot per tab: reactive set recomputed (120 ms) from _tabIsDirty.
  let dirtyTimer: ReturnType<typeof setTimeout> | null = null;
  function _refreshDirtyTabs(): void {
    const n = new Set<string>();
    for (const t of openTabs.value) {
      try {
        if (_tabIsDirty(t.path)) n.add(t.path);
      } catch (err) {
        log.debug("[editor] dirty check on disposed model:", err);
      }
    }
    const cur = e.dirtyTabs.value;
    if (n.size !== cur.size || [...n].some((p) => !cur.has(p))) e.dirtyTabs.value = n;
  }
  function _scheduleDirtyRefresh(): void {
    if (dirtyTimer) clearTimeout(dirtyTimer);
    dirtyTimer = setTimeout(() => {
      dirtyTimer = null;
      _refreshDirtyTabs();
    }, 120);
  }
  watch(e.isEditorDirty, _scheduleDirtyRefresh);
  watch(openTabs, _scheduleDirtyRefresh, { deep: true });

  // Tab strip overflow: the component measures and scrolls.
  function updateHiddenTabs(): void {
    e.tabStripRef.value?.measure();
  }
  watch(openTabs, () => nextTick(updateHiddenTabs), { deep: true });
  function scrollTabIntoView(path: string | null): void {
    e.tabStripRef.value?.scrollToTab(path);
  }
  watch(activeTabPath, (p) =>
    nextTick(() => {
      scrollTabIntoView(p);
      updateHiddenTabs();
    }),
  );
  function pickTabFromOverflow(path: string): void {
    e.showTabsOverflow.value = false;
    void switchTab(path);
    void nextTick(() => {
      scrollTabIntoView(path);
      updateHiddenTabs();
    });
  }

  // Tab context menu.
  function openTabCtxMenu(ev: Event & { clientX: number; clientY: number }, path: string): void {
    ev.preventDefault();
    ev.stopPropagation();
    const pos = positionMenu(ev.clientX, ev.clientY, window.innerWidth, window.innerHeight);
    e.tabCtxMenu.value = { show: true, x: pos.x, y: pos.y, path };
  }
  function closeTabCtxMenu(): void {
    e.tabCtxMenu.value = { ...e.tabCtxMenu.value, show: false };
  }
  /** Closes a list of tabs through closeTab (confirmation included); pinned ones survive. */
  async function closeEach(paths: string[]): Promise<void> {
    for (const p of paths) {
      try {
        await closeTab(p, null);
      } catch (err) {
        log.debug("[editor] tab close refused:", err);
      }
    }
  }
  async function closeOtherTabs(path: string): Promise<void> {
    closeTabCtxMenu();
    await closeEach(openTabs.value.filter((t) => t.path !== path && !t.pinned).map((t) => t.path));
  }
  async function closeTabsToRight(path: string): Promise<void> {
    closeTabCtxMenu();
    const i = openTabs.value.findIndex((t) => t.path === path);
    if (i < 0) return;
    await closeEach(
      openTabs.value
        .slice(i + 1)
        .filter((t) => !t.pinned)
        .map((t) => t.path),
    );
  }
  async function closeAllTabs(): Promise<void> {
    closeTabCtxMenu();
    await closeEach(openTabs.value.filter((t) => !t.pinned).map((t) => t.path));
  }
  function togglePinTab(path: string): void {
    closeTabCtxMenu();
    const tabs = togglePin(openTabs.value, path);
    if (!tabs) return;
    openTabs.value = tabs;
    void nextTick(() => scrollTabIntoView(activeTabPath.value));
  }
  function tabIsPinned(path: string): boolean {
    return !!openTabs.value.find((x) => x.path === path)?.pinned;
  }
  function reorderTabs(tabs: EditorTab[]): void {
    openTabs.value = tabs;
  }
  function tabIcon(name: string | { name?: string }): FileMeta {
    try {
      return fileMeta(typeof name === "string" ? name : name.name || "");
    } catch (err) {
      log.debug("[editor] tab icon lookup failed:", err);
      return { icon: "ph-file", color: "text-slate-400" };
    }
  }
  const tabHints = computed(() => homonymHints(openTabs.value));
  function copyTabPath(path: string): void {
    closeTabCtxMenu();
    if (!path) return;
    const ok = (): void => showToast(t("editor:tabs.path_copied", { path }));
    const failed = (): void => {
      if (copyFallback(path)) ok();
      else showToast(t("editor:tabs.copy_failed"), "error");
    };
    if (navigator.clipboard && window.isSecureContext)
      navigator.clipboard.writeText(path).then(ok).catch(failed);
    else failed();
  }

  // Previous / next (Alt+← / Alt+→).
  const back: Position[] = [];
  const forward: Position[] = [];
  let navSilent = false;
  function currentPosition(): Position | null {
    const p = activeTabPath.value;
    if (!p) return null;
    let line = 1;
    let col = 1;
    try {
      const ed = monacoRef.instance;
      if (ed && ed.getModel() === models[p]) {
        const pos = ed.getPosition();
        if (pos) {
          line = pos.lineNumber;
          col = pos.column;
        }
      }
    } catch (err) {
      log.debug("[editor] cursor position unreadable:", err);
    }
    return { path: p, line, col };
  }
  function _pushNav(): void {
    if (navSilent) return;
    const pos = currentPosition();
    if (!pos) return;
    const lastEntry = back[back.length - 1];
    if (lastEntry && lastEntry.path === pos.path && lastEntry.line === pos.line) return;
    back.push(pos);
    if (back.length > 100) back.shift();
    forward.length = 0;
  }
  async function goTo(pos: Position): Promise<void> {
    navSilent = true;
    try {
      if (openTabs.value.some((t) => t.path === pos.path)) await switchTab(pos.path);
      else await openFile(pos.path, false);
    } finally {
      navSilent = false;
    }
    const ed = monacoRef.instance;
    if (ed && ed.getModel() === models[pos.path]) {
      const p = { lineNumber: pos.line, column: pos.col };
      try {
        ed.setPosition(p);
        ed.revealPositionInCenterIfOutsideViewport(p);
        ed.focus();
      } catch (err) {
        log.debug("[editor] cursor move skipped:", err);
      }
    }
  }
  async function navBack(): Promise<void> {
    const pos = back.pop();
    if (!pos) return;
    const cur = currentPosition();
    if (cur) forward.push(cur);
    await goTo(pos);
  }
  async function navForward(): Promise<void> {
    const pos = forward.pop();
    if (!pos) return;
    const cur = currentPosition();
    if (cur) back.push(cur);
    await goTo(pos);
  }

  const inFlight: Record<string, Promise<void>> = {};
  const largeWarned = new Set<string>();

  /** Opens `path` (reloaded by default); a concurrent call on the same path shares the same opening. */
  async function openFile(rawPath: string, forceReload?: boolean, opts?: OpenOptions): Promise<void> {
    const path = l.canon(rawPath);
    if (!path) return;
    const force = forceReload !== false;
    const silent = !!opts?.quiet;
    const already = inFlight[path];
    if (already) return already;
    const promise = open(path, force, silent);
    inFlight[path] = promise;
    try {
      await promise;
    } finally {
      delete inFlight[path];
    }
  }

  /** Viewer, .docx or text; a modified tab is never overwritten (conflict), a read failure removes the tab unless it existed with its model. */
  async function open(path: string, force: boolean, silent: boolean): Promise<void> {
    if (!e.showEditor.value) {
      e.showEditor.value = true;
      await nextTick();
      void s.fs.loadSandboxFiles();
    }
    const mode = vis._resolveFileViewMode(path);
    // Read while the panel slides in: Monaco waits for its end.
    const url = sandboxUrl("download?path=") + encodeURIComponent(path);
    const text = mode === "monaco" ? http.response(url) : null;
    await l.initMonaco();
    const ed = monacoRef.instance;
    if (!ed) return;
    e.editorMode.value = "code";
    e.isDiffView.value = false;
    if (activeTabPath.value && activeTabPath.value !== path) {
      _pushNav();
      _saveCurrentViewState();
    }
    const keepOnFailure = !!openTabs.value.find((t) => t.path === path) && modelOk(path);
    if (!openTabs.value.find((t) => t.path === path))
      openTabs.value.push({ path, name: path.split("/").pop() ?? path });
    activeTabPath.value = path;
    e.editorFilePath.value = path;

    if (mode === "office") {
      if (models[path]) registry.dispose(path);
      originalFileContent[path] = "";
      await vis.officeOpen(path, { force });
      l.robustLayout();
      return;
    }
    if (mode === "image") {
      vis.imageViewerPath.value = url;
      originalFileContent[path] = "";
      l.robustLayout();
      return;
    }
    if (mode === "hex") {
      if (models[path]) registry.dispose(path);
      await vis._openHex(path);
      originalFileContent[path] = "";
      l.robustLayout();
      return;
    }
    if (mode === "docx") {
      await openDocx(path);
      if (modelOk(path) && activeTabPath.value === path) {
        try {
          const m = models[path];
          if (m) ed.setModel(m);
          ed.updateOptions({ readOnly: true });
        } catch (err) {
          log.debug("[editor] editor already disposed:", err);
        }
      }
      l.robustLayout();
      return;
    }

    try {
      const reply = await (text ?? http.response(url));
      if (reply.type === "ok") {
        const mtimeDisk = disk._mtimeOf(reply.headers);
        const diskSha = disk._shaOf(reply.headers);
        const read = await readTextOrBinary(reply.value);
        if ("binary" in read) {
          vis._setWith(vis.binaryPaths, path);
          if (models[path]) registry.dispose(path);
          originalFileContent[path] = "";
          if (activeTabPath.value === path) await vis._openHex(path);
          l.robustLayout();
          return;
        }
        const content = read.text;
        e.openTransientFail.delete(path);
        if (content.length > 5 * 1024 * 1024 && !largeWarned.has(path)) {
          largeWarned.add(path);
          showToast(t("editor:tabs.large_file", { size: Math.round(content.length / 1048576) }), "info");
        }
        const lang = languageOf(path);
        let realigned = false;
        if (!modelOk(path)) {
          registry.dispose(path);
          registry.ensure(path, content, lang);
          s.statusBar._detectIndentation(models[path]);
          realigned = true;
        } else if (force) {
          const m = models[path];
          if (m) {
            const originalBefore = originalFileContent[path];
            const localModified = originalBefore !== undefined && m.getValue() !== originalBefore;
            if (localModified && !l.isStreamActive(path)) {
              const sameBase = diskSha ? diskSha === disk.fileShas[path] : content === originalBefore;
              if (sameBase || content === originalBefore) {
                disk._setBase(path, mtimeDisk, diskSha);
              } else {
                setIn(e.diskConflicts, path, { mtime: mtimeDisk, missing: false });
                disk._handledDiskMtime[path] = diskSha || mtimeDisk;
              }
            } else {
              disk._syncModelEol(m, read.eol);
              if (m.getValue() !== content && !l.isStreamActive(path)) {
                if (applyEdit(m, m.getValue(), content)) realigned = true;
                else {
                  // The buffer did not take the disk: conflict kept, base unchanged, nothing is overwritten on save.
                  setIn(e.diskConflicts, path, { mtime: mtimeDisk, missing: false });
                  showToast(withAdvice(t("editor:tabs.reload_failed")), "error");
                }
              } else realigned = true;
            }
            if (m.getLanguageId() !== lang) window.monaco?.editor.setModelLanguage(m, lang);
          }
        }
        if (realigned) disk._adoptDisk(path, { ...read, mtime: mtimeDisk, sha: diskSha });
        if (realigned && vis.readOnlyTabs.value.has(path) && !disk.fileFormats[path]?.lossy) {
          vis.readOnlyTabs.value.delete(path);
          if (activeTabPath.value === path) vis._applyActiveReadOnly();
        }
        l.rememberRecent(path);
        l.scheduleLint(path);
        l.scheduleScmRefresh(path);
      } else {
        const name = path.split("/").pop() ?? path;
        let message: string;
        let brief: string;
        const notFound = reply.type === "rejected" && reply.status === 404;
        if (reply.type === "expired" || reply.type === "stale")
          message = brief = t("editor:open.session_expired", { name });
        else if (reply.type === "network") {
          message = t("editor:open.network", { name });
          brief = t("editor:open.network_brief", { name });
        } else if (notFound) message = brief = t("editor:open.not_found", { name });
        else if (reply.type === "server" && reply.status === 503) {
          message = t("editor:open.sandbox_down", { name });
          brief = t("editor:open.sandbox_down_brief", { name });
        } else {
          message = t("editor:open.failed", { name });
          brief = t("editor:open.failed_brief", { name });
        }
        if (!notFound) e.openTransientFail.add(path);
        else e.openTransientFail.delete(path);
        if (keepOnFailure && modelOk(path)) {
          showToast(_tabIsDirty(path) ? t("editor:open.changes_kept", { message: brief }) : brief, "error");
          if (activeTabPath.value === path) {
            try {
              const m = models[path];
              if (m) ed.setModel(m);
            } catch (err) {
              log.debug("[editor] editor already disposed:", err);
            }
            _restoreViewStateFor(path);
            l.updateDiffView();
          }
          l.robustLayout();
          return;
        }
        if (!silent) showToast(message, "error");
        const i = openTabs.value.findIndex((t) => t.path === path);
        if (i !== -1) {
          openTabs.value.splice(i, 1);
          registry.dispose(path);
          delete originalFileContent[path];
        }
        if (activeTabPath.value === path) {
          activeTabPath.value = openTabs.value.length
            ? (openTabs.value[openTabs.value.length - 1]?.path ?? null)
            : null;
          const active = activeTabPath.value;
          try {
            if (active && modelOk(active)) {
              const m = models[active];
              if (m) ed.setModel(m);
            } else if (!active) ed.setModel(null);
          } catch (err) {
            log.debug("[editor] editor already disposed:", err);
          }
        }
        return;
      }
    } catch {
      showToast(t("editor:open.read_interrupted", { name: path.split("/").pop() ?? path }), "error");
    }
    if (modelOk(path) && activeTabPath.value === path) {
      try {
        const m = models[path];
        if (m) ed.setModel(m);
      } catch (err) {
        log.debug("[editor] editor already disposed:", err);
      }
      _restoreViewStateFor(path);
      l.updateDiffView();
    }
    l.robustLayout();
    if (path.toLowerCase().endsWith(".html")) s.preview.previewPath.value = path;
  }

  /** .docx: text extracted by the server, tab read-only. */
  async function openDocx(path: string): Promise<void> {
    const r = await http.request(
      sandboxUrl("read-docx?path=") + encodeURIComponent(path),
      {},
      { schema: docxSchema },
    );
    if (r.type === "ok") {
      const text = r.value.text || "";
      originalFileContent[path] = text;
      vis.readOnlyTabs.value.add(path);
      const m = models[path];
      if (!modelOk(path) || !m) {
        registry.dispose(path);
        registry.ensure(path, text, "plaintext");
      } else {
        if (!replaceContent(m, text)) {
          showToast(withAdvice(t("editor:open.docx_failed")), "error");
          return;
        }
        window.monaco?.editor.setModelLanguage(m, "plaintext");
      }
      showToast(t("editor:open.docx_read_only"));
    } else if (r.type === "server" && r.status === 501) {
      showToast(t("editor:open.docx_unsupported"), "error");
    } else {
      reportFailure(showToast, r, withAdvice(t("editor:open.docx_failed")));
    }
  }

  /** View state of the tab left is captured, and the pending save delay is flushed before the switch (it would otherwise target the new tab). */
  async function switchTab(path: string): Promise<void> {
    if (activeTabPath.value && activeTabPath.value !== path) {
      _pushNav();
      _saveCurrentViewState();
    }
    const leaving = activeTabPath.value;
    if (s.saveService.delayedPath("left")) {
      void s.saveService.flush("left");
    } else if (
      leaving &&
      leaving !== path &&
      settings.value?.editor_auto_save === "on_blur" &&
      _tabIsDirty(leaving)
    ) {
      void l.saveEditorContent({ silent: true, path: leaving });
    }
    activeTabPath.value = path;
    e.editorFilePath.value = path;
    e.isEditorDirty.value = _tabIsDirty(path);
    if (isViewerMode(vis._resolveFileViewMode(path))) {
      await openFile(path, true);
      return;
    }
    if (!modelOk(path)) {
      registry.dispose(path);
      await openFile(path, true);
      return;
    }
    try {
      const m = models[path];
      if (m) monacoRef.instance?.setModel(m);
      _restoreViewStateFor(path);
      if (e.isDiffView.value) l.updateDiffView();
    } catch (err) {
      log.debug("[editor] editor already disposed:", err);
    }
    if (path.toLowerCase().endsWith(".html")) s.preview.previewPath.value = path;
    l.robustLayout();
    l.scheduleLint(path);
    l.rememberRecent(path);
    l.scheduleScmRefresh(path);
  }

  /** Modified tab: saved first in automatic mode, else asked; backup copy confirmed; right pane reassigned. */
  async function closeTab(path: string, ev?: Event | null, force?: boolean): Promise<void> {
    ev?.stopPropagation();
    if (openTabs.value.findIndex((t) => t.path === path) === -1) return;
    if (!force && _tabIsDirty(path)) {
      if ((settings.value?.editor_auto_save || "off") !== "off") {
        if (s.saveService.delayedPath("left") === path) s.saveService.cancelDelay("left");
        if (s.saveService.delayedPath("right") === path) s.saveService.cancelDelay("right");
        await l.saveEditorContent({ silent: true, path });
      }
      if (_tabIsDirty(path)) {
        const name = path.split("/").pop() ?? path;
        const choice = ctx.openChoice
          ? await ctx.openChoice(t("editor:open.save_title", { name }), t("editor:open.save_text"), [
              { id: "discard", label: t("editor:open.dont_save"), tone: "danger" },
              { id: "save", label: t("common:actions.save"), tone: "primary" },
            ])
          : (await openConfirm(
                t("editor:open.close_unsaved_title"),
                name,
                true,
                t("editor:open.close_unsaved"),
                t("common:actions.cancel"),
              ))
            ? "discard"
            : null;
        if (!choice) return;
        if (choice === "save") {
          await l.saveEditorContent({ path });
          if (_tabIsDirty(path)) return;
        }
      }
    }
    if (!force && e.assistantStash.value[path]) {
      const name = path.split("/").pop() ?? path;
      if (
        !(await openConfirm(
          t("editor:open.close_title", { name }),
          t("editor:open.close_stash_text"),
          true,
          t("editor:open.close_anyway"),
          t("common:actions.cancel"),
        ))
      )
        return;
    }
    const i = openTabs.value.findIndex((t) => t.path === path);
    if (i === -1) return;
    _clearViewStateFor(path);
    disk._dropBase(path);
    e.restorePending.delete(path);
    setIn(e.diskConflicts, path, null);
    setIn(e.assistantStash, path, null);
    l.clearScm(path);
    openTabs.value.splice(i, 1);
    void nextTick(() => scrollTabIntoView(activeTabPath.value));
    registry.dispose(path);
    delete originalFileContent[path];
    if (vis.readOnlyTabs.value.has(path)) vis.readOnlyTabs.value.delete(path);
    vis.forgetViewer(path);
    if (path === activeTabPath.value) {
      const next = openTabs.value[Math.min(i, openTabs.value.length - 1)];
      if (next) {
        void switchTab(next.path);
      } else {
        activeTabPath.value = null;
        try {
          monacoRef.instance?.setModel(null);
        } catch (err) {
          log.debug("[editor] editor already disposed:", err);
        }
        try {
          monacoRef.diff?.setModel(null);
        } catch (err) {
          log.debug("[editor] diff editor already disposed:", err);
        }
      }
    }
    if (path === e.splitTabPath.value && e.splitMode.value === "code") {
      const other = openTabs.value.find(
        (t) => t.path !== activeTabPath.value && !vis.officeIsViewerPath(t.path),
      );
      if (e.splitView.value && other) l.setSplitFile(other.path);
      else {
        e.splitTabPath.value = null;
        l.exitSplit();
      }
    }
  }

  return {
    _saveCurrentViewState,
    _restoreViewStateFor,
    _clearViewStateFor,
    _tabIsDirty,
    _scheduleDirtyRefresh,
    updateHiddenTabs,
    scrollTabIntoView,
    pickTabFromOverflow,
    openTabCtxMenu,
    closeTabCtxMenu,
    closeOtherTabs,
    closeTabsToRight,
    closeAllTabs,
    togglePinTab,
    tabIsPinned,
    reorderTabs,
    tabIcon,
    tabHints,
    copyTabPath,
    _pushNav,
    navBack,
    navForward,
    openFile,
    switchTab,
    closeTab,
    disposeTabs(): void {
      if (dirtyTimer) clearTimeout(dirtyTimer);
      dirtyTimer = null;
    },
  };
}
