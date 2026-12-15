// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/saving.ts — tab saving (auto-delay, disk precondition, 409/412/503 refusals, conflict window), Save All, Python format and lint (ruff), session history. */
import { captureSession } from "../auth/session-guard";
import { formatTime } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import { nextTick, ref } from "vue";
import type { Ref } from "vue";

import { decodeText } from "./reading";
import { reportFailure, withAdvice } from "./failure";
import { minimalEdit } from "./model-writing";
import type { EditorContext, EditorState, Model } from "./state";
import { setIn } from "./state";
import type { EditorSettings } from "./instances";
import type { ApiResult } from "../../platform/http/result";
import type { EditorLinks, SaveOptions, EditorServices } from "./links";
import type { SaveSnapshot, SaveOutcome, SaveServiceOptions } from "./save-service";
import {
  decodeJson,
  readRaw,
  saveSchema,
  historyEntrySchema,
  formatSchema,
  lintSchema,
  saveRefusalSchema,
  historySessionSchema,
} from "./sandbox-schemas";
import type { HistoryEntry, HistorySession, HistoryVersion } from "./sandbox-schemas";

const sandboxUrl = (endpoint: string): string => "/api/sandbox/" + endpoint;
const POST = { method: "POST" } as const;

const AUTO_DELAYS: Readonly<Record<string, number>> = {
  off: 0,
  "30s": 30_000,
  "1min": 60_000,
  "2min": 120_000,
  on_blur: 0,
};

const HISTORY_SOURCES: Readonly<Record<string, TextKey>> = {
  editor: "editor:history.sources.editor",
  assistant: "editor:history.sources.assistant",
  replace: "editor:explorer.replace",
  upload: "editor:history.sources.upload",
  restore: "editor:history.sources.restore",
  git: "editor:explorer.views.git",
  shell: "editor:history.sources.shell",
  other: "editor:history.sources.other",
};

/** Label of the source of a version (an unknown source is shown as is). */
export function historySource(source: string | undefined): string {
  const key = HISTORY_SOURCES[source ?? ""];
  return key ? t(key) : (source ?? "");
}

type ConflictDetail = { mtime?: number | null; missing?: boolean };

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Reason a history version is unavailable, or null. */
export function versionError(v: Partial<HistoryVersion> | null | undefined): string | null {
  if (!v) return t("editor:history.version.not_found");
  if (v.too_big) return t("editor:history.version.too_big");
  if (v.unknown) return t("editor:history.version.unknown");
  if (!v.exists) return t("editor:history.version.absent");
  if (!v.sha) return t("editor:history.version.unavailable");
  return null;
}

export function historyTime(ts: number | null | undefined): string {
  if (!ts) return "";
  try {
    return formatTime(ts * 1000, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch (err) {
    log.debug("[editor] time format failed:", err);
    return "";
  }
}

export function setupEditorSave(
  e: EditorState,
  s: EditorServices,
  l: EditorLinks,
  ctx: EditorContext,
  settings: Ref<EditorSettings>,
  invalidateContainer: () => void,
) {
  const { activeTabPath, originalFileContent, isEditorDirty, diskConflicts, assistantStash, monacoRef } = e;
  const { models, vis, disk: disk } = s;
  const { showToast, http } = ctx;
  const modelOk = (p: string | null | undefined): boolean => !!p && s.registry.ok(p);

  // Monotonic version per model: a recreated model never restarts under an already written version.
  const epochs = new WeakMap<Model, number>();
  let nextEpoch = 1;
  function modelVersion(m: Model): number {
    let base = epochs.get(m);
    if (base === undefined) {
      base = nextEpoch++ * 1e9;
      epochs.set(m, base);
    }
    return base + m.getVersionId();
  }
  function readSnapshot(path: string): SaveSnapshot | null {
    const m = models[path];
    return m && modelOk(path) ? { text: m.getValue(), version: modelVersion(m) } : null;
  }

  const autoDelay = (): number => AUTO_DELAYS[settings.value?.editor_auto_save || "off"] || 0;
  /** Delay of the left pane (path fixed at the keystroke); 'off' and 'on_blur' set none. */
  function _scheduleAutoSave(): void {
    s.saveService.schedule("left", activeTabPath.value ?? "", autoDelay());
  }
  function _scheduleAutoSaveRight(): void {
    const p = e.splitTabPath.value;
    if (!p) {
      s.saveService.cancelDelay("right");
      return;
    }
    s.saveService.schedule("right", p, autoDelay());
  }

  let guardPath: string | null = null;
  // 412 conflict shown after the write lock is released (otherwise "Overwrite" stayed inoperative).
  const conflictsToShow = new Map<string, ConflictDetail>();

  /** Path fixed at the call; one write in flight per file, an explicit action that fell during the flight restarts with the latest content. */
  async function saveEditorContent(opts?: SaveOptions): Promise<void> {
    await saveEditorContentOk(opts);
  }

  /** True if the content is on disk (or already up to date); false if refused or failed. */
  async function saveEditorContentOk(opts?: SaveOptions): Promise<boolean> {
    const silent = !!opts?.silent;
    const force = !!opts?.force;
    if (!activeTabPath.value && !opts?.path) return false;
    if (l.isStreamActive(opts?.path || activeTabPath.value)) {
      if (!silent) showToast(t("editor:save.refused_streaming"), "info");
      return false;
    }
    const path = opts?.path || activeTabPath.value || "";
    if (vis.officeIsViewerPath(path)) {
      if (!silent) showToast(t("editor:status.read_only"), "info");
      return false;
    }
    if (vis._isReadOnlyTab(path)) {
      if (!silent) {
        const why =
          vis._resolveFileViewMode(path) === "docx"
            ? t("editor:save.refused_docx")
            : disk.fileFormats[path]?.lossy
              ? t("editor:save.refused_encoding")
              : vis._binaryRefused.has(path)
                ? t("editor:save.refused_binary")
                : t("editor:save.refused_diff_tab");
        showToast(why, "error");
      }
      return false;
    }
    if (!modelOk(path)) {
      if (!silent) showToast(t("editor:save.model_unavailable"), "error");
      return false;
    }
    guardPath = path;
    let outcome: Promise<SaveOutcome>;
    try {
      const o: SaveServiceOptions = opts?.source
        ? { silent: silent, force, source: opts.source }
        : { silent: silent, force };
      outcome = s.saveService.save(path, o);
    } finally {
      guardPath = null;
    }
    const result = await outcome;
    const detail = conflictsToShow.get(path);
    if (detail) {
      conflictsToShow.delete(path);
      await presentConflict(path, detail);
    }
    return result === "saved" || result === "up-to-date";
  }

  /** Guard for resumes: a queued write goes through the refusals of saveEditorContent again. */
  function _saveRefused(path: string, silent: boolean): boolean {
    if (l.isStreamActive(path)) {
      if (!silent) showToast(t("editor:save.refused_streaming"), "info");
      return true;
    }
    return vis.officeIsViewerPath(path) || vis._isReadOnlyTab(path) || !modelOk(path);
  }

  let autoFailing = false;
  /** Autosave failure: one toast per streak (never one per attempt); the caller has already left out a finished session. */
  function signalAutosaveFailure(cause: unknown): void {
    log.warnThrottled("editor:autosave failed", "[editor] autosave failed:", cause);
    if (autoFailing) return;
    autoFailing = true;
    showToast(withAdvice(t("editor:save.autosave_failed")), "error");
  }

  /** POST /save of a content read by the save service; true if the disk received it. */
  async function _writeEditorContent(path: string, content: string, o: SaveServiceOptions): Promise<boolean> {
    const silent = !!o.silent;
    const force = !!o.force;
    if (guardPath !== path && _saveRefused(path, silent)) return false;
    if (silent && !force && diskConflicts.value[path]) return false;
    const base = disk.fileMtimes.value[path];
    const format = disk.fileFormats[path];
    const body: Record<string, unknown> = {
      path: path,
      content: format?.bom ? "\uFEFF" + content : content,
    };
    if (o.source) body["source"] = o.source;
    else if (e.restorePending.has(path)) body["source"] = "restore";
    if (!force) {
      if (disk.fileShas[path]) body["expected_sha256"] = disk.fileShas[path];
      else if (typeof base === "number") body["expected_mtime"] = base;
    }
    const alive = captureSession(ctx.session);
    const r = await http.text(sandboxUrl("save"), POST, { json: body });
    if (r.type === "ok") {
      autoFailing = false;
      const reply = decodeJson(r.value, saveSchema);
      const mtime = reply?.mtime ?? null;
      let sha = reply?.sha256 ?? null;
      originalFileContent[path] = content;
      l.scheduleDirtyRefresh();
      const stillModified = modelOk(path) && models[path]?.getValue() !== content;
      if (path === activeTabPath.value) {
        isEditorDirty.value = stillModified;
        if (e.isDiffView.value) l.updateDiffView();
      }
      if (!silent) showToast(stillModified ? t("editor:save.saved_newer_changes") : t("editor:save.saved"));
      s.preview.refreshPreview();
      l.scheduleLint(path, content);
      s.git._gitAutoRefresh();
      if (!sha) {
        try {
          sha = await sha256Hex(String(body["content"]));
        } catch {
          sha = null;
        }
      }
      disk._setBase(path, mtime, sha);
      e.restorePending.delete(path);
      setIn(diskConflicts, path, null);
      if (s.git.explorerTab.value === "history") void loadHistorySession();
      setIn(assistantStash, path, null);
      l.scheduleScmRefresh(path);
      s.fs.scheduleQuotaRefresh();
      return true;
    }
    // Session ended or stale reply: already announced, nothing to add (no autosave failure streak).
    if (r.type === "expired" || r.type === "stale" || r.type === "aborted") return false;
    if (r.type === "network") {
      if (silent) {
        if (alive()) signalAutosaveFailure(r.reason);
      } else showToast(t("editor:save.not_saved"), "error");
    } else if (r.type === "server" && r.status === 503) {
      invalidateContainer();
      if (silent) signalAutosaveFailure("HTTP 503");
      else showToast(t("editor:save.sandbox_unavailable"), "error");
    } else if (r.type === "rejected" && r.status === 412) {
      const detail = readRaw(r.error.raw, saveRefusalSchema)?.detail;
      const d = detail && typeof detail === "object" ? detail : {};
      if (d.unreadable) {
        showToast(t("editor:save.unreadable", { name: path.split("/").pop() ?? path }), "error");
        return false;
      }
      setIn(diskConflicts, path, { mtime: d.mtime ?? null, missing: !!d.missing });
      if (!silent) conflictsToShow.set(path, d);
    } else if (r.type === "conflict") {
      const detail = readRaw(r.error.raw, saveRefusalSchema)?.detail;
      if (detail && typeof detail === "object" && (detail.code === "is_dir" || detail.code === "not_dir")) {
        setIn(diskConflicts, path, { mtime: null, missing: true });
        const name = path.split("/").pop() ?? path;
        const isDir = detail.code === "is_dir";
        showToast(
          isDir ? t("editor:save.now_folder", { name }) : t("editor:save.parent_is_file", { name }),
          "error",
        );
        return false;
      }
      if (detail && typeof detail === "object" && detail.code === "exists") {
        showToast(detail.message || t("editor:save.name_taken"), "error");
        return false;
      }
      vis._binaryRefused.add(path);
      vis.readOnlyTabs.value.add(path);
      if (activeTabPath.value === path) vis._applyActiveReadOnly();
      const refusal = typeof detail === "string" ? detail : detail?.message;
      showToast(refusal || t("editor:save.refused_ask_admin"), "error");
    } else if (silent && r.type === "server") {
      signalAutosaveFailure("HTTP " + r.status);
    } else {
      reportFailure(showToast, r, withAdvice(t("editor:save.error")), { detail: true });
    }
    return false;
  }

  async function presentConflict(path: string, detail: ConflictDetail): Promise<void> {
    if (!ctx.openChoice) return;
    const name = path.split("/").pop() ?? path;
    const missing = !!detail.missing;
    const choice = await ctx.openChoice(
      missing
        ? t("editor:save.conflict_deleted", { name: name })
        : t("editor:save.conflict_changed", { name: name }),
      missing ? t("editor:save.conflict_deleted_help") : t("editor:save.conflict_changed_help"),
      missing
        ? [{ id: "overwrite", label: t("editor:banners.recreate"), tone: "primary" }]
        : [
            { id: "reload", label: t("common:actions.reload"), tone: "neutral" },
            { id: "compare", label: t("editor:banners.compare"), tone: "neutral" },
            { id: "overwrite", label: t("editor:banners.overwrite"), tone: "danger" },
          ],
    );
    if (choice === "overwrite") await saveEditorContent({ path: path, force: true });
    else if (choice === "compare") await disk.conflictCompare(path);
    else if (choice === "reload") await disk._reloadFromDisk(path);
  }

  /** "Save all" ("+" menu, Ctrl+Alt+S): named cause for each file left modified. */
  async function saveAllTabs(): Promise<void> {
    e.showEditorMore.value = false;
    l.closeTabCtxMenu();
    const dirty = e.openTabs.value
      .map((tab) => tab.path)
      .filter((p) => l.tabIsDirty(p) && !vis.officeIsViewerPath(p));
    if (!dirty.length) {
      showToast(t("editor:save.nothing_to_save"));
      return;
    }
    for (const p of dirty) {
      try {
        await saveEditorContent({ path: p, silent: true });
      } catch (err) {
        log.warn("[editor] save of a modified tab failed:", err);
      }
    }
    const remaining = dirty.filter((p) => l.tabIsDirty(p));
    if (!remaining.length) {
      showToast(t("editor:save.files_saved", { count: dirty.length }));
      return;
    }
    const why = (p: string): string => {
      const c = diskConflicts.value[p];
      if (c) return c.missing ? t("editor:save.why_deleted") : t("editor:save.why_changed");
      if (vis._isReadOnlyTab(p)) return t("editor:save.why_read_only");
      return t("editor:save.why_error");
    };
    showToast(
      t("editor:save.files_unsaved", {
        count: remaining.length,
        list: remaining
          .map((p) => t("editor:save.file_reason", { name: p.split("/").pop() ?? p, reason: why(p) }))
          .join(", "),
      }),
      "error",
    );
    const firstConflict = remaining.find((p) => diskConflicts.value[p]);
    if (firstConflict && activeTabPath.value !== firstConflict) void l.switchTab(firstConflict);
  }

  /** "Format document" for Python: `ruff format` on the server; a syntax error leaves the document intact. */
  async function _formatPython(
    m: Model,
  ): Promise<Array<{ range: ReturnType<Model["getFullModelRange"]>; text: string }>> {
    if (!m || m.isDisposed()) return [];
    const path = Object.keys(models).find((k) => models[k] === m) || "file.py";
    const r = await http.request(sandboxUrl("format"), POST, {
      json: { content: m.getValue(), filename: path.split("/").pop() },
      schema: formatSchema,
    });
    if (r.type !== "ok") {
      // Unreadable reply: already logged by the client, the document stays as it is.
      if (r.type !== "invalid")
        reportFailure(showToast, r, withAdvice(t("editor:save.format_failed")), { detail: true });
      return [];
    }
    if (r.value.content === m.getValue()) return [];
    return [{ range: m.getFullModelRange(), text: r.value.content }];
  }

  async function lintCurrentFile(path: string, code: string): Promise<void> {
    const monaco = window.monaco;
    if (!path || !path.endsWith(".py")) {
      const m = models[path];
      if (monaco && m) monaco.editor.setModelMarkers(m, "ruff", []);
      return;
    }
    const r = await http.request(sandboxUrl("lint"), POST, {
      json: { content: code, filename: path.split("/").pop() },
      schema: lintSchema,
    });
    // No message nor marker removed on a failure: the next check will resume (unreadable reply: logged by the client).
    if (r.type !== "ok") return;
    const m = models[path];
    if (!window.monaco || !m || m.isDisposed()) return;
    window.monaco.editor.setModelMarkers(
      m,
      "ruff",
      r.value.diagnostics.map((x) => ({
        startLineNumber: x.row,
        startColumn: x.col,
        endLineNumber: x.end_row,
        endColumn: x.end_col + 1,
        message: `[${String(x.code)}] ${x.message}`,
        severity: x.severity,
        source: "ruff",
      })),
    );
  }

  let lintTimer: ReturnType<typeof setTimeout> | null = null;
  /** Debounced lint (800 ms); without `code`, a Python file's content is read when it fires (not on each keystroke), others are not read. */
  function scheduleLint(path: string, code?: string): void {
    if (lintTimer) clearTimeout(lintTimer);
    lintTimer = setTimeout(() => {
      lintTimer = null;
      if (!monacoRef.instance) return;
      const python = path.endsWith(".py") && modelOk(path);
      const text = typeof code === "string" ? code : python ? (models[path]?.getValue() ?? "") : "";
      void lintCurrentFile(path, text);
    }, 800);
  }

  // Session history: everything written, compared to the original (state before the first change).
  const historySession = ref<HistorySession | null>(null);
  const historyEntries = ref<Record<string, HistoryEntry | "loading">>({});
  const historyLoading = ref(false);
  const historyTexts = new Map<string, string>();

  /** History load failure: logged, toast unless session end or stale reply. */
  function signalHistoryFailure(r: ApiResult<unknown>): void {
    log.warnThrottled("editor:history load failed", "[editor] session history load failed:", r.type);
    reportFailure(showToast, r, withAdvice(t("editor:history.unavailable")));
  }

  async function loadHistorySession(): Promise<void> {
    historyLoading.value = true;
    try {
      const r = await http.request("/api/sandbox/history", {}, { schema: historySessionSchema });
      if (r.type === "ok") historySession.value = r.value;
      else signalHistoryFailure(r);
      for (const p of Object.keys(historyEntries.value)) void readEntry(p);
    } finally {
      historyLoading.value = false;
    }
  }
  function openHistoryPanel(): void {
    e.showEditorMore.value = false;
    s.git.explorerTab.value = "history";
    e.showExplorer.value = true;
    void loadHistorySession();
  }
  async function readEntry(path: string): Promise<HistoryEntry | null> {
    const r = await http.request(
      "/api/sandbox/history/file?path=" + encodeURIComponent(path),
      {},
      { schema: historyEntrySchema },
    );
    if (r.type !== "ok") {
      log.warnThrottled("editor:history entry empty", "[editor] history entry unavailable:", r.type);
      setIn(historyEntries, path, null);
      return null;
    }
    const entry = r.value;
    entry.versions = entry.versions.slice().reverse();
    setIn(historyEntries, path, entry);
    return entry;
  }
  function toggleHistoryFile(path: string): void {
    if (historyEntries.value[path]) {
      setIn(historyEntries, path, null);
      return;
    }
    setIn(historyEntries, path, "loading");
    void readEntry(path);
  }
  async function versionText(sha: string): Promise<string | null> {
    const known = historyTexts.get(sha);
    if (known !== undefined) return known;
    const r = await http.bytes("/api/sandbox/history/blob?sha=" + encodeURIComponent(sha));
    if (r.type !== "ok") {
      reportFailure(showToast, r, withAdvice(t("editor:history.version_unreadable")));
      return null;
    }
    const decoded = decodeText(new Uint8Array(await r.value.arrayBuffer()));
    if (historyTexts.size > 64) historyTexts.clear();
    historyTexts.set(sha, decoded.text);
    return decoded.text;
  }
  const isOpen = (p: string): boolean => e.openTabs.value.some((tab) => tab.path === p);
  const knownEntry = (p: string): HistoryEntry | null => {
    const v = historyEntries.value[p];
    return v && v !== "loading" ? v : null;
  };
  async function historyCompare(path: string, v: HistoryVersion): Promise<void> {
    const err = versionError(v);
    if (err || !v.sha) {
      showToast(err || t("editor:history.version.unavailable"), "info");
      return;
    }
    const text = await versionText(v.sha);
    if (text === null) return;
    if (knownEntry(path)?.current?.exists === false && !isOpen(path)) {
      showToast(t("editor:history.deleted_restore_first"), "info");
      return;
    }
    if (!isOpen(path)) await l.openFile(path, true, { quiet: true });
    l.showDiffForMessage(path, text, "history");
  }
  async function historyRestore(path: string, v: HistoryVersion): Promise<void> {
    const err = versionError(v);
    if (err || !v.sha) {
      showToast(err || t("editor:history.version.unavailable"), "info");
      return;
    }
    const text = await versionText(v.sha);
    if (text === null) return;
    if (knownEntry(path)?.current?.exists === false && !isOpen(path)) {
      // File deleted since: recreated as is, never over a file that reappeared (`if_absent`).
      const r = await http.request(sandboxUrl("save"), POST, {
        json: { path: path, content: text, if_absent: true, source: "restore" },
      });
      if (r.type === "ok") {
        showToast(t("editor:history.recreated", { name: path.split("/").pop() ?? path }));
        void s.fs.loadSandboxFiles();
        await l.openFile(path, true);
        void loadHistorySession();
      } else {
        // A server refusal (4xx) says why: text or the `message` of the object.
        const detail =
          r.type === "rejected" || r.type === "forbidden" || r.type === "conflict"
            ? readRaw(r.error.raw, saveRefusalSchema)?.detail
            : undefined;
        const refusal = typeof detail === "string" ? detail : detail?.message;
        if (refusal) showToast(refusal, "error");
        else reportFailure(showToast, r, withAdvice(t("editor:history.restore_failed")));
      }
      return;
    }
    if (!isOpen(path) || !modelOk(path)) await l.openFile(path, true, { quiet: true });
    const m = models[path];
    if (!m || !modelOk(path)) {
      showToast(t("editor:history.not_openable"), "error");
      return;
    }
    if (vis._isReadOnlyTab(path)) {
      showToast(t("editor:history.tab_read_only"), "error");
      return;
    }
    if (m.getValue() !== text) minimalEdit(m, m.getValue(), text);
    e.restorePending.add(path);
    if (activeTabPath.value !== path) await l.switchTab(path);
    isEditorDirty.value = l.tabIsDirty(path);
    l.scheduleDirtyRefresh();
    showToast(t("editor:history.restored_in_tab"));
  }
  /** "Diff from original": the active tab compared to its state at the start of the session. */
  async function toggleOriginalDiff(): Promise<void> {
    e.showEditorMore.value = false;
    const path = activeTabPath.value;
    if (!path) return;
    if (e.isDiffView.value && e.diffBase.value === "history") {
      e.isDiffView.value = false;
      e.diffBase.value = "saved";
      void nextTick(() => l.robustLayout());
      return;
    }
    const entry = await readEntry(path);
    if (!entry) {
      showToast(t("editor:history.no_change_in_session"), "info");
      return;
    }
    await historyCompare(path, entry.original);
  }

  return {
    readSnapshot,
    _scheduleAutoSave,
    _scheduleAutoSaveRight,
    saveEditorContent,
    saveEditorContentOk,
    _writeEditorContent,
    saveAllTabs,
    _formatPython,
    lintCurrentFile,
    scheduleLint,
    historySession,
    historyEntries,
    historyLoading,
    historySource,
    loadHistorySession,
    openHistoryPanel,
    toggleHistoryFile,
    historyCompare,
    historyRestore,
    historyTime: historyTime,
    toggleOriginalDiff,
    disposeSaving(): void {
      if (lintTimer) clearTimeout(lintTimer);
      lintTimer = null;
    },
  };
}
