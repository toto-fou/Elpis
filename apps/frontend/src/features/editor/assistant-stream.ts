// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/assistant-stream.ts — assistant writes into the editor: full content (`updateEditor`) or a stream from a write tool (`stream*`, batches coalesced per frame, one undo step per stream), backup copy of unsaved changes, changed lines highlighted. */
import { nextTick } from "vue";
import type { Ref } from "vue";
import type * as M from "monaco-editor";

import { log } from "../../platform/log";
import { minimalEdit } from "./model-writing";
import type { EditorContext, EditorState, StreamState, Model } from "./state";
import { setIn } from "./state";
import type { EditorSettings } from "./instances";
import { languageOf } from "./languages";
import type { DiskRead } from "./disk";
import type { EditorLinks, EditorServices } from "./links";

interface DiskWrite extends DiskRead {
  mtime?: number | null;
  sha?: string | null;
}

interface WriteStreamOptions {
  append?: boolean;
  preloadContent?: string | null;
}

interface EditSpec {
  action?: string;
  old_str?: string;
  start_line?: number | string;
  end_line?: number | string;
  preloadContent?: string | null;
}

interface EndStreamOptions {
  success?: boolean;
  finalContent?: string;
  disk?: DiskWrite | null;
}

const BATCH_MIN = 2;
const BATCH_MAX = 4096;
/** Batch size ≈ backlog / CATCH_UP: the visible speed follows the emission speed. */
const CATCH_UP = 3;

/** Size of the next batch to apply for a given backlog. */
export function batchSize(backlog: number): number {
  return Math.min(backlog, Math.max(BATCH_MIN, Math.min(BATCH_MAX, Math.ceil(backlog / CATCH_UP))));
}

/** Position after inserting `fragment` at (line, col). */
export function advance(line: number, col: number, fragment: string): { line: number; col: number } {
  const nl = (fragment.match(/\n/g) || []).length;
  if (!nl) return { line, col: col + fragment.length };
  return { line: line + nl, col: fragment.length - fragment.lastIndexOf("\n") };
}

const nextFrame = (fn: () => void): void => {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(fn);
  else setTimeout(fn, 16);
};

export function setupEditorAssistantWrites(
  e: EditorState,
  s: EditorServices,
  l: EditorLinks,
  ctx: EditorContext,
  settings: Ref<EditorSettings>,
) {
  const {
    monacoRef,
    openTabs,
    activeTabPath,
    originalFileContent,
    isEditorDirty,
    writeStreams,
    assistantStash,
  } = e;
  const { registry: registry, models, vis, disk: disk, preview: preview } = s;
  const modelOk = (p: string | null | undefined): boolean => !!p && registry.ok(p);
  const range = (a: number, b: number, c: number, d: number): M.Range | null =>
    window.monaco ? new window.monaco.Range(a, b, c, d) : null;
  const pushEdits = (m: Model, edits: M.editor.IIdentifiedSingleEditOperation[]): void => {
    m.pushEditOperations([], edits, () => null);
  };
  const stopUndo = (m: Model | undefined): void => {
    try {
      if (m && !m.isDisposed()) m.pushStackElement();
    } catch (err) {
      log.debug("[editor] undo stop skipped:", err);
    }
  };

  /** Highlights the changed lines for 3 s (setting "highlight edited lines"). */
  function _flashChangedLines(m: Model, span: { startLine: number; endLine: number } | null): void {
    const ed = monacoRef.instance;
    const monaco = window.monaco;
    if (!ed || !span || !monaco) return;
    if (ed.getModel() !== m) return;
    if (settings.value?.editor_edit_highlight === false) return;
    const decos: M.editor.IModelDeltaDecoration[] = [];
    for (let ln = span.startLine; ln <= span.endLine; ln++) {
      decos.push({
        range: new monaco.Range(ln, 1, ln, 1),
        options: {
          isWholeLine: true,
          className: "elpis-changed-line-highlight",
          linesDecorationsClassName: "elpis-changed-line-gutter",
          stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        },
      });
    }
    let ids: string[] = [];
    try {
      ids = ed.deltaDecorations([], decos);
    } catch (err) {
      log.debug("[editor] highlight skipped:", err);
      return;
    }
    setTimeout(() => {
      try {
        const cur = monacoRef.instance;
        if (!cur || !ids.length || m.isDisposed() || cur.getModel() !== m) return;
        cur.deltaDecorations(ids, []);
      } catch (err) {
        log.debug("[editor] highlight clear skipped:", err);
      }
    }, 3200);
  }

  /** The assistant is about to rewrite `path`: the tab's unsaved changes are copied (Restore banner). */
  function _stashBeforeAssistantWrite(path: string): void {
    const m = models[path];
    if (!m || !modelOk(path) || !l.tabIsDirty(path)) return;
    const before = assistantStash.value[path];
    if (before && isStreamActive(path)) return;
    const cur = m.getValue();
    if (before && before.content === cur) return;
    setIn(assistantStash, path, { content: cur, ts: Date.now() });
  }

  /** Editor opened (unless the setting says otherwise), active tab and model ready for an assistant write. */
  async function _ensureFileInEditor(path: string, initial: string): Promise<Model | null> {
    if (!settings.value.enable_editor) return null;
    if (vis.officeIsViewerPath(path)) return null;
    if (!e.showEditor.value) {
      if (settings.value.auto_open_editor_on_write === false) return null;
      e.showEditor.value = true;
      e.showExplorer.value = false;
      await nextTick();
      void s.fs.loadSandboxFiles();
    }
    await l.initMonaco();
    const ed = monacoRef.instance;
    if (!ed) return null;
    e.editorMode.value = "code";
    if (!openTabs.value.find((t) => t.path === path))
      openTabs.value.push({ path, name: path.split("/").pop() ?? path });
    activeTabPath.value = path;
    e.editorFilePath.value = path;
    if (!modelOk(path)) {
      registry.dispose(path);
      try {
        registry.ensure(path, initial || "", languageOf(path));
      } catch (err) {
        log.warn("[editor] _ensureModel failed for", path, err);
        return null;
      }
    }
    const m = models[path];
    if (m && modelOk(path)) {
      try {
        ed.setModel(m);
      } catch (err) {
        log.debug("[editor] editor already disposed:", err);
      }
    }
    l.robustLayout();
    return m && modelOk(path) ? m : null;
  }

  /** Full content written by the assistant (fallback without a stream): minimal edit, changed lines highlighted. */
  async function updateEditor(rawPath: string, content: string, diskWrite?: DiskWrite | null): Promise<void> {
    const path = l.canon(rawPath);
    const d = diskWrite || {};
    if (!settings.value.enable_editor) return;
    if (vis.officeIsViewerPath(path)) {
      await vis.editorRefreshViewer(path);
      return;
    }
    if (!e.showEditor.value) {
      if (settings.value.auto_open_editor_on_write === false) return;
      e.showEditor.value = true;
      e.showExplorer.value = false;
      await nextTick();
      void s.fs.loadSandboxFiles();
    }
    await l.initMonaco();
    const ed = monacoRef.instance;
    if (!ed) return;
    e.editorMode.value = "code";
    if (!openTabs.value.find((t) => t.path === path))
      openTabs.value.push({ path, name: path.split("/").pop() ?? path });
    activeTabPath.value = path;
    e.editorFilePath.value = path;
    _stashBeforeAssistantWrite(path);
    originalFileContent[path] = content;
    setIn(e.diskConflicts, path, null);
    if (!modelOk(path)) {
      registry.dispose(path);
      registry.ensure(path, content, languageOf(path));
    }
    const m = models[path];
    if (m && modelOk(path)) {
      try {
        ed.setModel(m);
      } catch (err) {
        log.debug("[editor] editor already disposed:", err);
      }
    }
    l.robustLayout();
    if (!m || m.isDisposed()) return;
    disk._syncModelEol(m, d.eol);
    const current = m.getValue();
    if (current === content) {
      disk._adoptDisk(path, d);
      isEditorDirty.value = false;
      preview.refreshPreview();
      if (path.toLowerCase().endsWith(".html")) preview.previewPath.value = path;
      return;
    }
    const span = minimalEdit(m, current, content);
    disk._adoptDisk(path, d);
    isEditorDirty.value = false;
    if (span) _flashChangedLines(m, span);
    try {
      const cur = monacoRef.instance;
      if (cur && cur.getModel() === m) {
        if (span) cur.revealLineInCenter(span.startLine);
        else cur.revealPositionInCenter({ lineNumber: 1, column: 1 });
      }
    } catch (err) {
      log.debug("[editor] reveal skipped:", err);
    }
    preview.refreshPreview();
    if (path.toLowerCase().endsWith(".html")) preview.previewPath.value = path;
  }

  // User scrolling during the stream: automatic follow stops (200 ms after an internal action).
  function followScroll(stream: StreamState): void {
    const ed = monacoRef.instance;
    if (!ed) return;
    stream._lastInternalAction = Date.now();
    stream._scrollDisp = ed.onDidScrollChange(() => {
      if (!stream.active) return;
      if (Date.now() - (stream._lastInternalAction || 0) < 200) return;
      stream.userGrabbed = true;
    });
  }
  const internalAction = (stream: StreamState): void => {
    stream._lastInternalAction = Date.now();
  };
  function showCursor(stream: StreamState): void {
    const ed = monacoRef.instance;
    if (stream.userGrabbed || !ed) return;
    const m = models[stream.path];
    if (!m || m.isDisposed() || ed.getModel() !== m) return;
    try {
      internalAction(stream);
      ed.revealPosition({ lineNumber: stream.curLine, column: stream.curCol });
    } catch (err) {
      log.debug("[editor] reveal skipped:", err);
    }
  }
  function releaseStream(path: string, stream: StreamState | undefined): void {
    if (!stream) return;
    try {
      stream._scrollDisp?.dispose();
    } catch (err) {
      log.debug("[editor] scroll listener already disposed:", err);
    }
    stream._scrollDisp = null;
    stream.active = false;
    if (writeStreams[path] === stream) delete writeStreams[path];
  }
  function start(stream: StreamState, startLine: number, startCol: number): void {
    writeStreams[stream.path] = stream;
    e.isTypingEffect.value = true;
    // Only the written tab loses its "modified" mark.
    if (activeTabPath.value === stream.path) isEditorDirty.value = false;
    followScroll(stream);
    try {
      internalAction(stream);
      monacoRef.instance?.revealPositionInCenter({ lineNumber: startLine, column: startCol });
    } catch (err) {
      log.debug("[editor] reveal skipped:", err);
    }
  }

  /** Prepares the stream write of a full file (`append`: at the end); false if impossible. */
  async function streamOpenForWrite(rawPath: string, opts: WriteStreamOptions = {}): Promise<boolean> {
    let path = rawPath;
    try {
      path = l.canon(rawPath);
      if (!path || !settings.value.enable_editor) return false;
      const append = !!opts.append;
      if (writeStreams[path]?.active) await streamFinalize(path, { success: false });
      const tabExisted = openTabs.value.some((t) => t.path === path);
      const existing = models[path];
      const beforeKnown = (!!existing && !existing.isDisposed()) || typeof opts.preloadContent === "string";
      _stashBeforeAssistantWrite(path);
      const m = await _ensureFileInEditor(path, opts.preloadContent || "");
      if (!m) return false;
      const before = m.getValue();
      stopUndo(m);
      const beforeOrig = originalFileContent[path];
      let line: number;
      let col: number;
      if (append) {
        line = m.getLineCount();
        col = m.getLineMaxColumn(line);
      } else {
        try {
          const last = m.getLineCount();
          const r = range(1, 1, last, m.getLineMaxColumn(last));
          if (!r) return false;
          pushEdits(m, [{ range: r, text: "" }]);
        } catch (err) {
          log.warn("[editor] stream reset write failed:", err);
          return false;
        }
        line = 1;
        col = 1;
      }
      start(
        {
          path,
          kind: append ? "write_append" : "write_full",
          createdTab: !tabExisted,
          preSnapshot: before,
          preOriginal: beforeOrig,
          preKnown: beforeKnown,
          curLine: line,
          curCol: col,
          startLineStream: line,
          active: true,
          userGrabbed: false,
          _scrollDisp: null,
          _lastInternalAction: Date.now(),
        },
        line,
        col,
      );
      return true;
    } catch (err) {
      log.warn("[editor] streamOpenForWrite failed for", path, err);
      e.isTypingEffect.value = false;
      releaseStream(path, writeStreams[path]);
      return false;
    }
  }

  /** Prepares the stream write of an edit (`str_replace`, `replace`, `insert`); false if the zone is not found. */
  async function streamLocateEdit(rawPath: string, spec: EditSpec = {}): Promise<boolean> {
    let path = rawPath;
    try {
      path = l.canon(rawPath);
      if (!path || !settings.value.enable_editor) return false;
      const action = (spec.action || "").toLowerCase();
      if (writeStreams[path]?.active) await streamFinalize(path, { success: false });
      const tabExisted = openTabs.value.some((t) => t.path === path);
      _stashBeforeAssistantWrite(path);
      const m = await _ensureFileInEditor(path, spec.preloadContent || "");
      if (!m) return false;
      const before = m.getValue();
      stopUndo(m);
      const beforeOrig = originalFileContent[path];
      let line = 1;
      let col = 1;
      try {
        if (action === "str_replace") {
          const old = String(spec.old_str || "");
          if (!old || !before) return false;
          const r = m.findMatches(old, true, false, true, null, false)[0]?.range;
          if (!r) return false;
          pushEdits(m, [{ range: r, text: "" }]);
          line = r.startLineNumber;
          col = r.startColumn;
        } else if (action === "replace") {
          const begin = Math.max(1, parseInt(String(spec.start_line), 10) || 1);
          const end = Math.max(begin, parseInt(String(spec.end_line), 10) || begin);
          const n = m.getLineCount();
          const a = Math.min(begin, n);
          const b = Math.min(end, n);
          const r = range(a, 1, b, m.getLineMaxColumn(b));
          if (!r) return false;
          pushEdits(m, [{ range: r, text: "" }]);
          line = a;
          col = 1;
        } else if (action === "insert") {
          let begin = parseInt(String(spec.start_line), 10);
          if (isNaN(begin)) begin = 0;
          const n = m.getLineCount();
          if (begin === 0) {
            line = 1;
            col = 1;
          } else if (begin === -1 || begin > n) {
            const last = Math.max(n, 1);
            const endCol = m.getLineMaxColumn(last);
            if (m.getLineContent(last).length > 0) {
              const r = range(last, endCol, last, endCol);
              if (!r) return false;
              pushEdits(m, [{ range: r, text: "\n" }]);
              line = last + 1;
              col = 1;
            } else {
              line = last;
              col = 1;
            }
          } else {
            line = Math.min(begin, n);
            col = 1;
          }
        } else {
          return false;
        }
      } catch (err) {
        log.warn("[editor] stream start failed:", err);
        return false;
      }
      start(
        {
          path,
          kind: "edit_" + action,
          createdTab: !tabExisted,
          preSnapshot: before,
          preOriginal: beforeOrig,
          curLine: line,
          curCol: col,
          startLineStream: line,
          active: true,
          userGrabbed: false,
          _scrollDisp: null,
          _lastInternalAction: Date.now(),
        },
        line,
        col,
      );
      return true;
    } catch (err) {
      log.warn("[editor] streamLocateEdit failed for", path, err);
      e.isTypingEffect.value = false;
      releaseStream(path, writeStreams[path]);
      return false;
    }
  }

  function streamWriteChunk(path: string, fragment: string): void {
    const stream = writeStreams[l.canon(path)];
    if (!stream || !stream.active || !fragment) return;
    stream.pendingChunk = (stream.pendingChunk || "") + fragment;
    scheduleBatch(stream);
  }

  function applyFragment(stream: StreamState, fragment: string): boolean {
    const m = models[stream.path];
    if (!m || m.isDisposed()) {
      stream.active = false;
      return false;
    }
    internalAction(stream);
    try {
      const r = range(stream.curLine, stream.curCol, stream.curLine, stream.curCol);
      if (!r) return false;
      pushEdits(m, [{ range: r, text: fragment, forceMoveMarkers: true }]);
    } catch {
      stream.active = false;
      return false;
    }
    const pos = advance(stream.curLine, stream.curCol, fragment);
    stream.curLine = pos.line;
    stream.curCol = pos.col;
    showCursor(stream);
    return true;
  }

  function scheduleBatch(stream: StreamState): void {
    if (stream._flushScheduled) return;
    stream._flushScheduled = true;
    nextFrame(() => {
      stream._flushScheduled = false;
      if (!stream.active) {
        stream.pendingChunk = "";
        return;
      }
      const buffer = stream.pendingChunk || "";
      if (!buffer) return;
      const n = batchSize(buffer.length);
      stream.pendingChunk = buffer.substring(n);
      applyFragment(stream, buffer.substring(0, n));
      if (stream.pendingChunk.length > 0 && stream.active) scheduleBatch(stream);
    });
  }

  function flushSync(stream: StreamState): void {
    if (!stream.pendingChunk) return;
    const buffer = stream.pendingChunk;
    stream.pendingChunk = "";
    if (stream.active) applyFragment(stream, buffer);
  }

  /** Closes the stream: failure = back to the earlier content (tab created by the stream removed); success = reconciled with the final content. */
  async function streamFinalize(rawPath: string, opts: EndStreamOptions = {}): Promise<void> {
    const path = l.canon(rawPath);
    const stream = writeStreams[path];
    if (!stream) return;
    const ok = opts.success !== false;
    try {
      if (ok) {
        const deadline = Date.now() + 2000;
        while (stream.active && (stream.pendingChunk || stream._flushScheduled) && Date.now() < deadline) {
          await new Promise<void>((r) => nextFrame(() => r()));
        }
        flushSync(stream);
      }
      releaseStream(path, stream);
      if (!ok && stream.createdTab) {
        registry.dispose(path);
        delete originalFileContent[path];
        openTabs.value = openTabs.value.filter((t) => t.path !== path);
        if (activeTabPath.value === path) {
          const last = openTabs.value[openTabs.value.length - 1];
          if (last) {
            try {
              await l.switchTab(last.path);
            } catch (err) {
              log.debug("[editor] tab switch skipped:", err);
            }
          } else {
            activeTabPath.value = null;
            e.editorFilePath.value = "";
            try {
              monacoRef.instance?.setModel(null);
            } catch (err) {
              log.debug("[editor] editor already disposed:", err);
            }
          }
        }
        isEditorDirty.value = false;
        preview.refreshPreview();
        return;
      }
      const m = models[path];
      if (!m || m.isDisposed()) return;
      if (!ok) {
        const current = m.getValue();
        if (current !== stream.preSnapshot) minimalEdit(m, current, stream.preSnapshot || "");
        if (stream.preOriginal !== undefined) originalFileContent[path] = stream.preOriginal;
        setIn(assistantStash, path, null);
        l.scheduleDirtyRefresh();
        if (activeTabPath.value === path) isEditorDirty.value = false;
        if (activeTabPath.value === path || preview.previewPath.value === path) preview.refreshPreview();
        return;
      }
      if (typeof opts.finalContent === "string") {
        disk._syncModelEol(m, opts.disk?.eol);
        const current = m.getValue();
        if (current !== opts.finalContent) minimalEdit(m, current, opts.finalContent);
        disk._adoptDisk(path, opts.disk || {});
      } else {
        originalFileContent[path] = m.getValue();
        setIn(e.diskConflicts, path, null);
        disk.checkExternalModsSoon(300);
      }
      if (activeTabPath.value === path) isEditorDirty.value = false;
      l.scheduleDirtyRefresh();
      l.scheduleScmRefresh(path);
      try {
        const end = Math.min(Math.max(stream.curLine, stream.startLineStream || 1), m.getLineCount());
        const begin = Math.max(1, Math.min(stream.startLineStream || 1, end));
        _flashChangedLines(m, { startLine: begin, endLine: end });
      } catch (err) {
        log.debug("[editor] flash skipped:", err);
      }
      if (activeTabPath.value === path || preview.previewPath.value === path) preview.refreshPreview();
      if (activeTabPath.value === path && path.toLowerCase().endsWith(".html"))
        preview.previewPath.value = path;
    } finally {
      e.isTypingEffect.value = false;
      stopUndo(models[path]);
      releaseStream(path, writeStreams[path] === stream ? stream : undefined);
    }
  }

  function isStreamActive(path: string | null | undefined): boolean {
    return !!writeStreams[l.canon(path || "")]?.active;
  }

  function getStreamPreSnapshot(path: string): string | null {
    const stream = writeStreams[l.canon(path)];
    return stream && stream.preKnown !== false ? stream.preSnapshot : null;
  }

  function capturePreWrite(path: string): string | null {
    const m = path ? models[path] : undefined;
    if (!m || m.isDisposed()) return null;
    try {
      return m.getValue();
    } catch (err) {
      log.warn("[editor] model read failed:", err);
      return null;
    }
  }

  /** Streams in progress abandoned (session end, editor disabled). */
  function disposeStream(): void {
    for (const p of Object.keys(writeStreams)) releaseStream(p, writeStreams[p]);
  }

  return {
    _flashChangedLines,
    updateEditor,
    streamOpenForWrite,
    streamLocateEdit,
    streamWriteChunk,
    streamFinalize,
    isStreamActive,
    getStreamPreSnapshot,
    capturePreWrite,
    disposeStream,
  };
}
