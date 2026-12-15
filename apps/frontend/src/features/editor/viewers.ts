// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/viewers.ts — editor viewers without a Monaco model: image, hex, read-only, and Office/PDF previews. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { computed, ref, watch } from "vue";
import type { ComputedRef, Ref } from "vue";
import { schemaErreurApi, schemaReponsePreparerApercu } from "@elpis/contracts";
import { z } from "zod";

import {
  errorLabel,
  isViewerMode,
  officeKind,
  parseContentRange,
  viewModeForPath,
} from "../../utils/office-model";
import type { OfficeKind, ViewMode } from "../../utils/office-model";
import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";
import { reportFailure, withAdvice } from "./failure";
import { readRaw } from "./sandbox-schemas";
import { readHead, hexDump } from "./reading";
import type { HexLine } from "./reading";

type Preparation = z.infer<typeof schemaReponsePreparerApercu>;
type PreviewPages = NonNullable<Preparation["pages"]>;
type PreviewGrid = NonNullable<Preparation["grid"]>;

interface DocOffice {
  status: "loading" | "ready" | "error";
  kind: string | null | undefined;
  view: string | null | undefined;
  spin: boolean;
  startedAt?: number;
  key: string | null | undefined;
  pdfUrl: string | null | undefined;
  pages: PreviewPages | null;
  grid: PreviewGrid | null;
  has: Record<string, unknown>;
  error: { code: string; message: string } | null;
  reloadSeq: number;
}

interface HexData {
  bytes: Uint8Array;
  path: string;
  size: number;
}

interface EditorReadOnly {
  updateOptions(o: { readOnly: boolean }): void;
}

interface Tab {
  path: string;
}

interface ViewerRefs {
  openTabs: Ref<Tab[]>;
  activeTabPath: Ref<string | null>;
  settings: Ref<{ enable_editor?: boolean; auto_open_editor_on_write?: boolean; [key: string]: unknown }>;
  showEditor: Ref<boolean>;
  features?: Ref<{ office_preview?: boolean; [key: string]: unknown } | null | undefined> | undefined;
  readonly monacoRef: { instance: EditorReadOnly | null };
}

interface ViewerContext {
  http: HttpClient;
  showToast(message: string, type?: string): void;
}

interface ViewerCallbacks {
  url(endpoint: string): string;
  closeTab(path: string, ev: null, force: boolean): unknown;
  openFile(path: string, force: boolean): Promise<unknown>;
  setMtime(path: string, mtime: unknown): void;
  canonical(path: string): string;
}

const SPIN_MS = 400;
const TRANSIENT_CODES = ["busy", "timeout", "network", "changed"];
const PDF_FOLLOW_MS = 2500;
const PDF_FOLLOW_MAX = 120;

function withItem(r: Ref<Set<string>>, x: string): void {
  if (r.value.has(x)) return;
  const s = new Set(r.value);
  s.add(x);
  r.value = s;
}
function withoutItem(r: Ref<Set<string>>, x: string): void {
  if (!r.value.has(x)) return;
  const s = new Set(r.value);
  s.delete(x);
  r.value = s;
}

/** `detail` of a prepare error reply (object `{code, message}` or text), else `undefined`. */
function detailPreparation(r: ApiResult<unknown>): unknown {
  if (!("error" in r)) return undefined;
  return readRaw(r.error.raw, schemaErreurApi)?.detail;
}

export function setupEditorViewers(refs: ViewerRefs, ctx: ViewerContext, r: ViewerCallbacks) {
  const { http, showToast } = ctx;
  const { openTabs, activeTabPath } = refs;

  const binaryPaths = ref<Set<string>>(new Set());
  const officeTextFallback = ref<Set<string>>(new Set());
  const imageViewerPath = ref("");
  const hexViewerData = ref<HexData | null>(null);
  const hexViewerLoading = ref(false);
  const readOnlyTabs = ref<Set<string>>(new Set());
  const _binaryRefused = new Set<string>();

  function _officeFeatureOn(): boolean {
    const f = refs.features?.value;
    return !f || f.office_preview !== false;
  }
  function _resolveFileViewMode(path: string | null | undefined): ViewMode {
    return viewModeForPath(path ?? "", {
      officeEnabled: _officeFeatureOn(),
      binaryPaths: binaryPaths.value,
      textFallback: officeTextFallback.value,
    });
  }
  const activeFileViewMode = computed(() => _resolveFileViewMode(activeTabPath.value));
  const activeIsViewer = computed(() => isViewerMode(activeFileViewMode.value));
  function officeIsViewerPath(path: string | null | undefined): boolean {
    return !!path && isViewerMode(_resolveFileViewMode(path));
  }

  function _isReadOnlyTab(path: string | null | undefined): boolean {
    return !!path && readOnlyTabs.value.has(path);
  }
  /** Reapplies `readOnly` to the active tab after a `readOnlyTabs` change. */
  function _applyActiveReadOnly(): void {
    const ed = refs.monacoRef.instance;
    if (!ed) return;
    try {
      ed.updateOptions({ readOnly: _isReadOnlyTab(activeTabPath.value) });
    } catch (err) {
      log.debug("[editor] read-only update skipped:", err);
    }
  }
  watch(activeTabPath, () => _applyActiveReadOnly());

  const hexViewerLines: ComputedRef<HexLine[]> = computed(() =>
    hexViewerData.value?.bytes ? hexDump(hexViewerData.value.bytes, 4096) : [],
  );
  // Sequence and active tab: a slow read never shows in another tab.
  let hexSeq = 0;
  /** First 4 KB (Range), total size read from Content-Range. */
  async function _openHex(path: string): Promise<void> {
    const seq = ++hexSeq;
    hexViewerLoading.value = true;
    try {
      const response = await http.response(r.url("download?path=") + encodeURIComponent(path), {
        headers: { Range: "bytes=0-4095" },
      });
      if (response.type === "ok") {
        const res = response.value;
        const range = parseContentRange(res.headers.get("Content-Range"));
        const head = await readHead(res, 4096);
        let totalSize = range && range.total != null ? range.total : null;
        if (totalSize == null && res.status === 200)
          totalSize = Number(res.headers.get("Content-Length")) || head.length;
        if (seq === hexSeq && activeTabPath.value === path) {
          hexViewerData.value = {
            bytes: head,
            path,
            size: totalSize == null ? head.length : totalSize,
          };
        }
      } else if (seq === hexSeq) {
        {
          const message = withAdvice(t("editor:viewer.binary_failed"));
          reportFailure(showToast, response, message, { network: message });
        }
      }
    } catch {
      if (seq === hexSeq) showToast(withAdvice(t("editor:viewer.binary_interrupted")), "error");
    } finally {
      if (seq === hexSeq) hexViewerLoading.value = false;
    }
  }

  // Office previews: one request per tab (AbortController + sequence); a ready preview is kept during revalidation.
  const officeDocs = ref<Record<string, DocOffice>>({});
  const officeNow = ref(Date.now());
  const controls: Record<
    string,
    { ac: AbortController; seq: number; spin: ReturnType<typeof setTimeout> | null }
  > = Object.create(null) as Record<
    string,
    { ac: AbortController; seq: number; spin: ReturnType<typeof setTimeout> | null }
  >;
  const pdfFollows: Record<string, { key: string; n: number; timer: ReturnType<typeof setTimeout> | null }> =
    Object.create(null) as Record<
      string,
      { key: string; n: number; timer: ReturnType<typeof setTimeout> | null }
    >;
  let seqOffice = 0;
  let clock: ReturnType<typeof setInterval> | null = null;

  const officeActive = computed<DocOffice | null>(() => {
    const p = activeTabPath.value;
    if (!p || activeFileViewMode.value !== "office") return null;
    return officeDocs.value[p] ?? null;
  });

  /** Clock for "Converting… N s": runs only during a long load. */
  function syncClock(): void {
    const running = Object.values(officeDocs.value).some((e) => e.status === "loading" && e.spin);
    if (running && !clock) {
      officeNow.value = Date.now();
      clock = setInterval(() => {
        officeNow.value = Date.now();
      }, 1000);
    } else if (!running && clock) {
      clearInterval(clock);
      clock = null;
    }
  }
  function setDoc(path: string, entry: DocOffice | null): void {
    const next = { ...officeDocs.value };
    if (entry) next[path] = entry;
    else delete next[path];
    officeDocs.value = next;
    syncClock();
  }
  function _officeAbort(path: string): void {
    const c = controls[path];
    if (!c) return;
    if (c.spin) clearTimeout(c.spin);
    delete controls[path];
    c.ac.abort();
  }
  function stopPdfFollow(path: string): void {
    const s = pdfFollows[path];
    if (s?.timer) clearTimeout(s.timer);
    delete pdfFollows[path];
  }
  function _officeForget(path: string): void {
    _officeAbort(path);
    stopPdfFollow(path);
    if (officeDocs.value[path]) setDoc(path, null);
  }
  function _officeResetAll(): void {
    Object.keys(controls).forEach(_officeAbort);
    Object.keys(pdfFollows).forEach(stopPdfFollow);
    officeDocs.value = {};
    syncClock();
  }

  function prepare(path: string, view: string, signal?: AbortSignal) {
    const init: RequestInit = { method: "POST" };
    if (signal) init.signal = signal;
    return http.request(r.url("office/prepare"), init, {
      json: { path, view: view },
      schema: schemaReponsePreparerApercu,
    });
  }

  /** Heavy document: first pages arrive first; the manifest is re-read until the full version. */
  function followFullPdf(path: string, key: string): void {
    if (pdfFollows[path]?.key === key) return;
    stopPdfFollow(path);
    const follow: { key: string; n: number; timer: ReturnType<typeof setTimeout> | null } = {
      key,
      n: 0,
      timer: null,
    };
    pdfFollows[path] = follow;
    const tic = async (): Promise<void> => {
      follow.timer = null;
      const doc = officeDocs.value[path];
      if (!doc || doc.key !== key || doc.view !== "pages" || !openTabs.value.some((t) => t.path === path)) {
        stopPdfFollow(path);
        return;
      }
      if (++follow.n > PDF_FOLLOW_MAX) {
        stopPdfFollow(path);
        return;
      }
      const response = await prepare(path, "pages");
      const data: Preparation | null = response.type === "ok" ? response.value : null;
      const cur = officeDocs.value[path];
      if (!cur || cur.key !== key || pdfFollows[path] !== follow) {
        if (pdfFollows[path] === follow) stopPdfFollow(path);
        return;
      }
      if (data?.pages && data.key === key && !data.pages.partial) {
        setDoc(path, { ...cur, pages: data.pages, pdfUrl: data.pages.url });
        stopPdfFollow(path);
        return;
      }
      follow.timer = setTimeout(() => void tic(), PDF_FOLLOW_MS);
    };
    follow.timer = setTimeout(() => void tic(), PDF_FOLLOW_MS);
  }

  async function officeOpen(
    path: string,
    opts?: { view?: string; force?: boolean; reload?: boolean },
  ): Promise<void> {
    const o = opts || {};
    const kind: OfficeKind | null = officeKind(path);
    if (!path || !kind) return;
    const prev = officeDocs.value[path] ?? null;
    const view = o.view || prev?.view || (kind === "xlsx" ? "grid" : "pages");
    _officeAbort(path);
    const ctl = {
      ac: new AbortController(),
      seq: ++seqOffice,
      spin: null as ReturnType<typeof setTimeout> | null,
    };
    controls[path] = ctl;
    const keepReady = !!(prev && prev.status === "ready" && prev.view === view);
    if (!keepReady) {
      setDoc(path, {
        status: "loading",
        kind: kind,
        view: view,
        spin: false,
        startedAt: Date.now(),
        key: null,
        pdfUrl: null,
        pages: null,
        grid: null,
        has: prev?.has ?? {},
        error: null,
        reloadSeq: prev ? prev.reloadSeq : 0,
      });
      ctl.spin = setTimeout(() => {
        const cur = officeDocs.value[path];
        if (controls[path] === ctl && cur && cur.status === "loading") setDoc(path, { ...cur, spin: true });
      }, SPIN_MS);
    }
    const res = await prepare(path, view, ctl.ac.signal);
    const data = res.type === "ok" ? res.value : null;
    const detail = detailPreparation(res);
    // Abandoned (tab closed, view change, logout) or superseded.
    if (controls[path] !== ctl || ctl.ac.signal.aborted) return;
    if (ctl.spin) clearTimeout(ctl.spin);
    delete controls[path];
    if (!openTabs.value.some((t) => t.path === path)) {
      setDoc(path, null);
      return;
    }
    const cur = officeDocs.value[path] ?? null;
    if (data && data.key) {
      try {
        r.setMtime(path, data.mtime);
      } catch (err) {
        log.debug("[editor] base mtime not set:", err);
      }
      const same = !!(cur && cur.status === "ready" && cur.key === data.key && cur.view === data.view);
      if (same && !o.reload) return;
      setDoc(path, {
        status: "ready",
        kind: data.kind,
        view: data.view,
        spin: false,
        key: data.key,
        has: data.has ?? {},
        pdfUrl: data.pages ? data.pages.url : null,
        pages: data.pages ?? null,
        grid: data.grid ?? null,
        error: null,
        reloadSeq: (cur ? cur.reloadSeq : 0) + (o.reload ? 1 : 0),
      });
      if (data.pages?.partial) followFullPdf(path, data.key);
      return;
    }
    const obj =
      detail && typeof detail === "object" ? (detail as { code?: unknown; message?: unknown }) : null;
    let code = typeof obj?.code === "string" ? obj.code : "";
    const message = typeof obj?.message === "string" ? obj.message : "";
    if (res.type === "network" || res.type === "expired" || res.type === "stale" || res.type === "aborted")
      code = "network";
    else if (!code) code = "status" in res && res.status === 404 ? "not_found" : "failed";
    if (code === "not_found") {
      showToast(t("editor:open.not_found", { name: path.split("/").pop() ?? path }), "error");
      void r.closeTab(path, null, true);
      return;
    }
    // Transient revalidation failure: the shown preview stays.
    if (cur && cur.status === "ready" && TRANSIENT_CODES.includes(code)) return;
    setDoc(path, {
      status: "error",
      kind: kind,
      view: view,
      spin: false,
      key: null,
      pdfUrl: null,
      pages: null,
      grid: null,
      has: cur?.has ?? {},
      error: { code, message: message || errorLabel(code) },
      reloadSeq: cur ? cur.reloadSeq : 0,
    });
  }

  function officeSetView(view: string): void {
    const p = activeTabPath.value;
    if (p && officeActive.value && officeActive.value.view !== view) void officeOpen(p, { view: view });
  }
  function officeReload(): void {
    const p = activeTabPath.value;
    if (p) void officeOpen(p, { force: true, reload: true });
  }
  /** Text fallback for a docx when LibreOffice is missing. */
  function officeUseText(): void {
    const p = activeTabPath.value;
    if (!p || officeKind(p) !== "docx") return;
    _officeForget(p);
    withItem(officeTextFallback, p);
    void r.openFile(p, true);
  }

  /** Real sheet size announced by a chunk's headers, applied to the shown document. */
  function applySheetSize(key: string, sheet: number, headers: Headers): void {
    const sheetRows = parseInt(headers.get("X-Office-Rows") || "", 10);
    const sheetCols = parseInt(headers.get("X-Office-Cols") || "", 10);
    if (!Number.isFinite(sheetRows) || sheetRows <= 0) return;
    const p = activeTabPath.value;
    const doc = p ? officeDocs.value[p] : null;
    if (!p || !doc || doc.key !== key || !doc.grid) return;
    const sheetList = doc.grid.sheets;
    const f = sheetList[sheet];
    if (!f || (f.rows === sheetRows && (!Number.isFinite(sheetCols) || f.cols === sheetCols))) return;
    const nextSheets = sheetList.slice();
    nextSheets[sheet] = {
      ...f,
      rows: sheetRows,
      cols: Number.isFinite(sheetCols) && sheetCols > 0 ? Math.max(sheetCols, f.cols || 0) : f.cols,
    };
    setDoc(p, { ...doc, grid: { ...doc.grid, sheets: nextSheets } });
  }

  /** xlsx grid chunk (called by OfficeGrid); a 404 (server cache pruned) re-prepares the active tab. */
  async function officeFetchChunk(
    key: string,
    sheet: number,
    chunk: number,
    signal: AbortSignal,
  ): Promise<unknown> {
    const res = await http.request(
      r.url("office/sheet/" + key + "/" + sheet + "/" + chunk),
      { signal },
      { schema: z.unknown() },
    );
    if (res.type === "ok") {
      applySheetSize(key, sheet, res.headers);
      return res.value;
    }
    if (res.type === "rejected" && res.status === 404) {
      const p = activeTabPath.value;
      if (p && !signal.aborted) void officeOpen(p, { force: true });
    }
    throw new Error("office-chunk");
  }

  /** A tool wrote a file shown by a viewer: the preview is refreshed instead of injecting the content. */
  async function editorRefreshViewer(path: string): Promise<void> {
    const p = r.canonical(path);
    if (!p || !refs.settings.value.enable_editor) return;
    if (openTabs.value.some((t) => t.path === p)) {
      if (activeTabPath.value === p) await r.openFile(p, true);
      return;
    }
    if (!refs.showEditor.value && refs.settings.value.auto_open_editor_on_write === false) return;
    await r.openFile(p, true);
  }

  /** Forgets the viewer state of a closed tab. */
  function forgetViewer(path: string): void {
    if (imageViewerPath.value && imageViewerPath.value.includes(encodeURIComponent(path)))
      imageViewerPath.value = "";
    if (hexViewerData.value && hexViewerData.value.path === path) hexViewerData.value = null;
    _officeForget(path);
    withoutItem(binaryPaths, path);
    withoutItem(officeTextFallback, path);
    _binaryRefused.delete(path);
  }

  // Safety net: a tab removed other than by closeTab leaves no request in flight, no preview, no binary mark.
  watch(
    () => openTabs.value.map((t) => t.path).join("\n"),
    () => {
      const openPaths = new Set(openTabs.value.map((t) => t.path));
      Object.keys(controls).forEach((p) => {
        if (!openPaths.has(p)) _officeAbort(p);
      });
      Object.keys(officeDocs.value).forEach((p) => {
        if (!openPaths.has(p)) _officeForget(p);
      });
      for (const s of [binaryPaths, officeTextFallback]) {
        if ([...s.value].some((p) => !openPaths.has(p)))
          s.value = new Set([...s.value].filter((p) => openPaths.has(p)));
      }
      _binaryRefused.forEach((p) => {
        if (!openPaths.has(p)) _binaryRefused.delete(p);
      });
    },
  );

  /** Logout and release: requests in flight, previews, binary marks, hex bytes (nothing carries over to the next account). */
  function _resetViewersState(): void {
    _officeResetAll();
    binaryPaths.value = new Set();
    officeTextFallback.value = new Set();
    _binaryRefused.clear();
    hexSeq++;
    hexViewerData.value = null;
    hexViewerLoading.value = false;
    imageViewerPath.value = "";
  }

  return {
    binaryPaths,
    officeTextFallback,
    _binaryRefused,
    _resolveFileViewMode,
    activeFileViewMode,
    activeIsViewer,
    officeIsViewerPath,
    _setWith: withItem,
    _setWithout: withoutItem,
    imageViewerPath,
    hexViewerData,
    hexViewerLoading,
    hexViewerLines,
    readOnlyTabs,
    _isReadOnlyTab,
    _applyActiveReadOnly,
    _openHex,
    officeDocs,
    officeNow,
    officeActive,
    officeOpen,
    officeSetView,
    officeReload,
    officeUseText,
    officeFetchChunk,
    editorRefreshViewer,
    forgetViewer,
    _officeForget,
    _resetViewersState,
  };
}
