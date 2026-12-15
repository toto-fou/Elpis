// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/disk.ts — tab sync with the sandbox disk: base (mtime, sha256, format) of each tab, polling of external changes (`/check-mtimes`), reload, conflict and assistant-copy banners. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, nextTick, reactive, ref } from "vue";
import type { ComputedRef, Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { reportFailure, withAdvice } from "./failure";
import { checkSchema } from "./sandbox-schemas";
import type { Stale } from "./sandbox-schemas";

const reloadFailedMessage = (): string => withAdvice(t("editor:tabs.reload_failed"));

export interface DiskRead {
  binary?: boolean;
  text?: string;
  eol?: string | null;
  bom?: boolean;
  lossy?: boolean;
}

export interface DiskFormat {
  bom: boolean;
  eol: string | null;
  lossy: boolean;
}

export interface DiskConflict {
  mtime: number | null | undefined;
  missing: boolean;
}

export interface AssistantCopy {
  content: string;
  [key: string]: unknown;
}

export interface Banner {
  kind: "stash" | "missing" | "disk" | "encoding";
  path: string;
}

interface TextModel {
  getValue(): string;
  getEOL(): string;
  pushEOL(eol: number): void;
}

interface Tab {
  path: string;
}

interface DiskRefs<Model extends TextModel = TextModel> {
  openTabs: Ref<Tab[]>;
  activeTabPath: Ref<string | null>;
  isEditorDirty: Ref<boolean>;
  isDiffView: Ref<boolean>;
  readonly diffBase: Ref<string>;
  readOnlyTabs: Ref<Set<string>>;
  diskConflicts: Ref<Record<string, DiskConflict>>;
  assistantStash: Ref<Record<string, AssistantCopy>>;
  user: Ref<unknown>;
  showEditor: Ref<boolean>;
  readonly models: { ok(path: string): boolean; table: Record<string, Model> };
  readonly originalFileContent: Record<string, string | undefined>;
}

interface DiskContext {
  http: HttpClient;
  showToast(message: string, type?: string): void;
  openConfirm(title: string, text: string, danger?: boolean, ok?: string): Promise<boolean>;
}

export interface DiskCallbacks<Model extends TextModel = TextModel> {
  url(endpoint: string): string;
  lineEndings(): { LF: number; CRLF: number };
  saveInProgress(path: string): boolean;
  streamActive(path: string): boolean;
  isModified(path: string): boolean;
  viewMode(path: string): string;
  readText(res: Response): Promise<DiskRead>;
  /** False if the buffer did not take the requested text. */
  minimalEdit(model: Model, old: string, next: string): unknown;
  closeTab(path: string, ev: null, force: boolean): unknown;
  openOffice(path: string, opts: { force: boolean }): unknown;
  openFile(path: string, force: boolean): unknown;
  applyReadOnly(): void;
  updateDiff(): void;
  refreshModified(): void;
  refreshScm(path: string): void;
  compare(path: string, text: string, base: string): void;
  save(opts: { path: string; force: boolean }): Promise<unknown>;
  relayout(): void;
  gitAutoRefresh(): void;
  loadQuota(): unknown;
}

/** Disk identity already handled per path: sha256, else mtime (or the "missing", "not_file" state…). */
type DiskKey = string | number | null | undefined;

const POLL_MS = 30_000;
const LARGE_FILE = 20 * 1024 * 1024;

/** mtime of the disk version read in `X-Mtime`, else null. */
function mtimeOf(headers: Headers | null): number | null {
  try {
    const mt = headers?.get("X-Mtime");
    return mt ? parseFloat(mt) : null;
  } catch (err) {
    log.warn("[editor] X-Mtime header unreadable:", err);
    return null;
  }
}

/** Hex sha256 read in `X-Sha256`, else null. */
function shaOf(headers: Headers | null): string | null {
  try {
    const h = headers?.get("X-Sha256");
    return h && /^[0-9a-f]{64}$/.test(h) ? h : null;
  } catch (err) {
    log.warn("[editor] X-Sha256 header unreadable:", err);
    return null;
  }
}

function nameOf(path: string): string {
  return path.split("/").pop() ?? path;
}

export function setupEditorDisk<Model extends TextModel>(
  refs: DiskRefs<Model>,
  ctx: DiskContext,
  r: DiskCallbacks<Model>,
) {
  const { showToast, http, openConfirm } = ctx;
  const { openTabs, activeTabPath, isEditorDirty, isDiffView, diskConflicts, assistantStash } = refs;

  const fileMtimes = ref<Record<string, number>>({});
  const fileShas: Record<string, string> = Object.create(null) as Record<string, string>;
  const fileFormats = reactive<Record<string, DiskFormat>>({});
  const _handledDiskMtime: Record<string, DiskKey> = Object.create(null) as Record<string, DiskKey>;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let soonTimer: ReturnType<typeof setTimeout> | null = null;

  function _mapSet<T>(target: Ref<Record<string, T>>, path: string, value: T | null): void {
    const next = { ...target.value };
    if (value == null) delete next[path];
    else next[path] = value;
    target.value = next;
  }

  function _setBaseMtime(path: string, mtime: unknown): void {
    if (!path) return;
    if (typeof mtime === "number" && Number.isFinite(mtime)) fileMtimes.value[path] = mtime;
    else delete fileMtimes.value[path];
  }
  function _setBase(path: string, mtime: number | null | undefined, sha: string | null | undefined): void {
    _setBaseMtime(path, mtime);
    if (sha) fileShas[path] = sha;
    else delete fileShas[path];
    if (sha || mtime != null) _handledDiskMtime[path] = sha || (mtime as number);
  }
  function _dropBase(path: string): void {
    delete fileMtimes.value[path];
    delete fileShas[path];
    delete fileFormats[path];
    delete _handledDiskMtime[path];
  }
  /** Disk format of the tab; a lossy decoding makes the tab read-only (otherwise U+FFFD would be saved). */
  function _setFormat(path: string, read: DiskRead | null | undefined): void {
    if (!read) return;
    fileFormats[path] = { bom: !!read.bom, eol: read.eol || null, lossy: !!read.lossy };
    if (read.lossy) {
      refs.readOnlyTabs.value.add(path);
      if (activeTabPath.value === path) r.applyReadOnly();
    }
  }
  /** Aligns the model's line ending with the disk's (`pushEOL`: undoable). */
  function _syncModelEol(model: TextModel | null | undefined, eol: string | null | undefined): void {
    if (!model || (eol !== "lf" && eol !== "crlf")) return;
    try {
      const ends = r.lineEndings();
      const wanted = eol === "crlf" ? ends.CRLF : ends.LF;
      const current = model.getEOL() === "\r\n" ? ends.CRLF : ends.LF;
      if (current !== wanted) model.pushEOL(wanted);
    } catch (err) {
      log.debug("[editor] end-of-line change skipped:", err);
    }
  }
  /** The model exactly reflects the described disk version: reference, precondition base, format, conflict cleared. */
  function _adoptDisk(path: string, disk: DiskRead & { mtime?: number | null; sha?: string | null }): void {
    const m = refs.models.table[path];
    if (m && refs.models.ok(path)) refs.originalFileContent[path] = m.getValue();
    _setBase(path, disk.mtime, disk.sha);
    _setFormat(path, disk);
    _mapSet(diskConflicts, path, null);
  }

  async function _checkExternalMods(): Promise<void> {
    // A save in flight or an assistant stream excludes the tab: its base predates it.
    const paths = openTabs.value
      .map((t) => t.path)
      .filter(
        (p) =>
          (fileMtimes.value[p] !== undefined || fileShas[p]) && !r.saveInProgress(p) && !r.streamActive(p),
      );
    if (paths.length === 0) return;
    // Silent poll: a failure is logged by the client, the next one resumes.
    const reply = await http.request(
      "/api/sandbox/check-mtimes",
      { method: "POST" },
      {
        json: {
          files: paths.map((p) => {
            const mt = fileMtimes.value[p];
            const f: { path: string; mtime: number; sha256?: string } = {
              path: p,
              mtime: typeof mt === "number" ? mt : -1,
            };
            const sha = fileShas[p];
            if (sha) f.sha256 = sha;
            return f;
          }),
        },
        schema: checkSchema,
      },
    );
    if (reply.type !== "ok") return;
    const data = reply.value;
    try {
      const closed: string[] = [];
      for (const item of data.stale) {
        // Same content, only the date changed: the base advances silently.
        if (item.sha256 && fileShas[item.path] && item.sha256 === fileShas[item.path]) {
          _setBase(item.path, item.new_mtime, item.sha256);
          continue;
        }
        const key = item.missing
          ? "missing"
          : item.not_file
            ? "not_file"
            : item.unreadable
              ? "unreadable"
              : item.sha256 || item.new_mtime;
        if (_handledDiskMtime[item.path] === key) continue;
        _handledDiskMtime[item.path] = key;
        _handleExternalMod(item, closed);
      }
      if (closed.length) {
        showToast(t("editor:disk.gone", { count: closed.length, name: closed[0] ?? "" }), "info");
      }
    } catch (err) {
      log.warnThrottled("editor:external change check failed", "[editor] external change check failed:", err);
    }
  }

  /** Grouped "soon" check (after a shell command, a Git action, a terminal burst). */
  function checkExternalModsSoon(delay?: number | null): void {
    if (soonTimer) clearTimeout(soonTimer);
    soonTimer = setTimeout(
      () => {
        soonTimer = null;
        void _checkExternalMods();
      },
      delay == null ? 400 : delay,
    );
  }

  function _handleExternalMod(item: Stale, closed: string[] | null): void {
    const name = nameOf(item.path);
    if (item.missing || item.not_file) {
      // Modified tab: banner (Save will recreate it); clean tab: closed.
      if (r.isModified(item.path)) {
        _mapSet(diskConflicts, item.path, { mtime: null, missing: true });
      } else {
        void r.closeTab(item.path, null, true);
        if (closed) closed.push(name);
        else showToast(t("editor:disk.gone", { count: 1, name }), "info");
      }
      return;
    }
    if (item.unreadable) {
      showToast(t("editor:disk.unreadable", { name }), "error");
      return;
    }
    const mode = r.viewMode(item.path);
    if (mode === "office") {
      _setBase(item.path, item.new_mtime, item.sha256 || null);
      if (activeTabPath.value === item.path) void r.openOffice(item.path, { force: true });
      return;
    }
    if (mode === "image" || mode === "hex") {
      _setBase(item.path, item.new_mtime, item.sha256 || null);
      if (activeTabPath.value === item.path) void r.openFile(item.path, true);
      return;
    }
    if (mode !== "monaco") return;
    // Modified tab or large file: banner; clean tab: silent reload.
    if (r.isModified(item.path) || (item.size ?? 0) > LARGE_FILE) {
      _mapSet(diskConflicts, item.path, { mtime: item.new_mtime, missing: false });
    } else {
      void _reloadFromDisk(item.path, { quiet: true });
    }
  }

  /** Reloads a text tab from disk by minimal edit, without changing the active tab; true if the model reflects the disk. */
  async function _reloadFromDisk(path: string, opts?: { quiet?: boolean }): Promise<boolean> {
    const o = opts || {};
    if (!refs.models.ok(path) || r.streamActive(path)) return false;
    // Silent: a tab modified during the download is not overwritten.
    const wasModified = r.isModified(path);
    try {
      const reply = await http.response(r.url("download?path=") + encodeURIComponent(path));
      if (reply.type !== "ok") {
        if (!o.quiet)
          reportFailure(showToast, reply, reloadFailedMessage(), { network: reloadFailedMessage() });
        return false;
      }
      const mt = mtimeOf(reply.headers);
      const sha = shaOf(reply.headers);
      const read = await r.readText(reply.value);
      if (read.binary || !refs.models.ok(path) || r.streamActive(path)) return false;
      if (o.quiet && !wasModified && r.isModified(path)) {
        _mapSet(diskConflicts, path, { mtime: mt, missing: false });
        if (mt != null) _handledDiskMtime[path] = sha || mt;
        return false;
      }
      const model = refs.models.table[path] as Model;
      _syncModelEol(model, read.eol);
      const current = model.getValue();
      const text = read.text ?? "";
      if (current !== text && r.minimalEdit(model, current, text) === false) {
        // The buffer did not take the disk version: base and conflict stay, the next save will see the gap.
        showToast(reloadFailedMessage(), "error");
        return false;
      }
      _adoptDisk(path, { ...read, mtime: mt, sha });
      if (activeTabPath.value === path) {
        isEditorDirty.value = false;
        if (isDiffView.value) r.updateDiff();
      }
      r.refreshModified();
      r.refreshScm(path);
      return true;
    } catch {
      if (!o.quiet) showToast(reloadFailedMessage(), "error");
      return false;
    }
  }

  /** Current disk content for a comparison; empty string if absent, null if unreadable. */
  async function _fetchDiskText(path: string): Promise<string | null> {
    try {
      const reply = await http.response(r.url("download?path=") + encodeURIComponent(path));
      if (reply.type !== "ok") return reply.type === "rejected" && reply.status === 404 ? "" : null;
      const read = await r.readText(reply.value);
      return read.binary ? null : (read.text ?? "");
    } catch (err) {
      log.warn("[editor] disk content unreadable:", err);
      return null;
    }
  }

  async function conflictReload(path?: string | null): Promise<void> {
    const p = path || activeTabPath.value;
    if (!p) return;
    if (r.isModified(p)) {
      const ok = await openConfirm(
        t("editor:disk.reload_title"),
        t("editor:disk.reload_text", { name: nameOf(p) }),
        true,
        t("common:actions.reload"),
      );
      if (!ok) return;
    }
    if (isDiffView.value && activeTabPath.value === p) isDiffView.value = false;
    await _reloadFromDisk(p);
  }
  async function conflictCompare(path?: string | null): Promise<void> {
    const p = path || activeTabPath.value;
    if (!p) return;
    const disk = await _fetchDiskText(p);
    if (disk === null) {
      showToast(t("editor:disk.unreadable_version"), "error");
      return;
    }
    r.compare(p, disk, "disk");
  }
  async function conflictOverwrite(path?: string | null): Promise<void> {
    const p = path || activeTabPath.value;
    if (!p) return;
    await r.save({ path: p, force: true });
    // Conflict settled: the comparison with the previous disk version no longer has a purpose.
    if (
      !diskConflicts.value[p] &&
      isDiffView.value &&
      refs.diffBase.value === "disk" &&
      activeTabPath.value === p
    ) {
      isDiffView.value = false;
      refs.diffBase.value = "saved";
      void nextTick(() => r.relayout());
    }
  }
  function conflictDismiss(path?: string | null): void {
    const p = path || activeTabPath.value;
    if (p) _mapSet(diskConflicts, p, null);
  }

  function stashRestore(path?: string | null): void {
    const p = path || activeTabPath.value;
    if (!p) return;
    const copy = assistantStash.value[p];
    const model = refs.models.table[p];
    if (!copy || !model || !refs.models.ok(p)) {
      _mapSet(assistantStash, p, null);
      return;
    }
    if (r.minimalEdit(model, model.getValue(), copy.content) === false) {
      showToast(withAdvice(t("editor:history.restore_failed")), "error");
      return;
    }
    _mapSet(assistantStash, p, null);
    if (activeTabPath.value === p) isEditorDirty.value = r.isModified(p);
    if (isDiffView.value && activeTabPath.value === p) isDiffView.value = false;
    r.refreshModified();
    showToast(t("editor:disk.restored_unsaved"));
  }
  function stashCompare(path?: string | null): void {
    const p = path || activeTabPath.value;
    const copy = p ? assistantStash.value[p] : undefined;
    if (!p || !copy) return;
    r.compare(p, copy.content, "stash");
  }
  function stashDismiss(path?: string | null): void {
    const p = path || activeTabPath.value;
    if (p) _mapSet(assistantStash, p, null);
    if (isDiffView.value && refs.diffBase.value === "stash") isDiffView.value = false;
  }

  /** Banner of the active tab, most urgent first. */
  const activeBanner: ComputedRef<Banner | null> = computed(() => {
    const p = activeTabPath.value;
    if (!p) return null;
    if (assistantStash.value[p]) return { kind: "stash", path: p };
    const c = diskConflicts.value[p];
    if (c) return { kind: c.missing ? "missing" : "disk", path: p };
    if (fileFormats[p]?.lossy) return { kind: "encoding", path: p };
    return null;
  });

  function _stopMtimeChecks(): void {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }
  /** Periodic poll (30 s), only while the page is visible. */
  function _startMtimeChecks(): void {
    _stopMtimeChecks();
    pollTimer = setInterval(() => {
      if (document.visibilityState === "visible") void _checkExternalMods();
    }, POLL_MS);
  }

  // Back on the window (file touched from a terminal): immediate check, logged-in only.
  const onFocus = (): void => {
    if (!refs.user.value) return;
    void _checkExternalMods();
    if (refs.showEditor.value) r.gitAutoRefresh();
    if (refs.showEditor.value) void r.loadQuota();
  };
  window.addEventListener("focus", onFocus);

  /** Stops polling, the deferred check and the focus listener. */
  function disposeDisk(): void {
    _stopMtimeChecks();
    if (soonTimer) clearTimeout(soonTimer);
    soonTimer = null;
    window.removeEventListener("focus", onFocus);
  }

  return {
    fileMtimes,
    fileShas,
    fileFormats,
    _handledDiskMtime,
    _mapSet,
    _mtimeOf: mtimeOf,
    _shaOf: shaOf,
    _setBaseMtime,
    _setBase,
    _dropBase,
    _setFormat,
    _syncModelEol,
    _adoptDisk,
    _checkExternalMods,
    checkExternalModsSoon,
    _handleExternalMod,
    _reloadFromDisk,
    _fetchDiskText,
    conflictReload,
    conflictCompare,
    conflictOverwrite,
    conflictDismiss,
    stashRestore,
    stashCompare,
    stashDismiss,
    activeBanner,
    _startMtimeChecks,
    _stopMtimeChecks,
    disposeDisk,
  };
}
