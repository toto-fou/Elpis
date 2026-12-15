// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/editor/sandbox-import.ts — import of files and folders into the sandbox: space pre-check, multipart batches, large files in chunks, cancellable progress, queued imports. */
import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import { ref } from "vue";

import { schemaReponsePreControleEnvoi } from "@elpis/contracts";

import type { HttpClient } from "../../platform/http/client";
import { sendXhr } from "../../platform/http/xhr";
import type { XhrControl, XhrResponse } from "../../platform/http/xhr";
import { wasDropHandled } from "../../utils/drop";
import { draggedPaths } from "./tree";
import { attachImporter } from "./importer";

interface ImportProgress {
  active: boolean;
  phase: "prepare" | "upload";
  pct: number;
  files_done: number;
  total_files: number;
  current_file: string;
  skipped: number;
}

interface PathedFile {
  file: File;
  path: string;
}

interface ImportItem {
  file: File;
  rel: string;
}

interface ImportControl extends XhrControl {
  id: string;
  cancelled: boolean;
  xhr: XMLHttpRequest | null;
  fetchAbort: AbortController | null;
}

type ImportList = readonly File[] | readonly PathedFile[];

/** What the import reads from the editor, absent until it is mounted. */
interface EditorImportTarget {
  loadSandboxFiles?(): unknown;
  checkExternalModsSoon?(delay: number): unknown;
  moveItem(source: string, folder: string): unknown;
}

interface ImportDeps {
  readonly http: HttpClient;
  showToast(message: string, type?: string): void;
  handleSessionExpired(): void;
  editor(): EditorImportTarget | null;
}

/** Reply of the pre-check, optional fields: an absent field must not block the import. */
const precheckSchema = schemaReponsePreControleEnvoi.partial();

const CHUNK = 8 * 1024 * 1024;
const BATCH_BYTES = 12 * 1024 * 1024;
const BATCH_FILES = 40;
const SMALL_MAX = 8 * 1024 * 1024;
// Same bound as the server (pre-check): beyond it, only the total size is sent.
const PRECHECK_MAX = 20000;

const toNumber = (v: unknown): number => Number(v) || 0;

/** Size text ("12.4 GB" style) for the pre-check refusal messages. */
export function formatBytes(n: unknown): string {
  const v = Math.max(0, Number(n) || 0);
  const units: readonly [number, TextKey][] = [
    [1073741824, "editor:units.gb"],
    [1048576, "editor:units.mb"],
    [1024, "editor:snapshots.size_kb"],
  ];
  for (const [size, key] of units) {
    if (v >= size) return t(key, { value: formatNumber(v / size, { maximumFractionDigits: 1 }) });
  }
  return t("editor:units.bytes", { value: v });
}

const emptyProgress = (): ImportProgress => ({
  active: false,
  phase: "upload",
  pct: 0,
  files_done: 0,
  total_files: 0,
  current_file: "",
  skipped: 0,
});

function isPathList(list: ImportList): list is readonly PathedFile[] {
  const first = list[0] as PathedFile | File | undefined;
  return !!first && "file" in first && first.file instanceof Blob;
}

export function createSandboxImport(dep: ImportDeps) {
  const explorerDragOver = ref(false);
  const uploadProgress = ref<ImportProgress>(emptyProgress());
  let exitTimer: ReturnType<typeof setTimeout> | null = null;
  let current: ImportControl | null = null;
  let epoch = 0;
  let file: Promise<unknown> = Promise.resolve();
  let hideSeq = 0;

  const update = (p: Partial<ImportProgress>): void => {
    uploadProgress.value = { ...uploadProgress.value, ...p };
  };

  function onExplorerDragOver(): void {
    explorerDragOver.value = true;
    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
  }

  function onExplorerDragLeave(): void {
    exitTimer = setTimeout(() => {
      explorerDragOver.value = false;
    }, 100);
  }

  /** Cancels the import in progress and the queued ones; files already written stay. */
  function cancelSandboxUpload(): void {
    epoch++;
    const ctl = current;
    if (!ctl || ctl.cancelled) return;
    ctl.cancelled = true;
    try {
      ctl.xhr?.abort();
    } catch (err) {
      log.debug("[editor] upload abort skipped:", err);
    }
    try {
      ctl.fetchAbort?.abort();
    } catch (err) {
      log.debug("[editor] pre-check abort skipped:", err);
    }
  }

  // Removes the `.part` of an interrupted file, a second time 2.5 s later (chunk processed after the abandon).
  function removeChunks(rel: string, id: string): void {
    const url =
      "/api/sandbox/upload-chunk?path=" + encodeURIComponent(rel) + "&upload_id=" + encodeURIComponent(id);
    // Cleanup without follow-up: a failure is logged by the client, the server ends up purging the chunks.
    const go = (): void => void dep.http.request(url, { method: "DELETE" });
    go();
    setTimeout(go, 2500);
  }

  const send = (
    url: string,
    body: XMLHttpRequestBodyInit,
    progression: (loaded: number) => void,
    ctl: ImportControl,
  ): Promise<XhrResponse> => sendXhr(dep.http.session, url, body, progression, ctl);

  async function sendInChunks(
    url: string,
    blob: File,
    rel: string,
    progression: (done: number) => void,
    ctl: ImportControl,
  ): Promise<XhrResponse> {
    const size = blob.size || 0;
    const total = Math.max(1, Math.ceil(size / CHUNK));
    for (let idx = 0; idx < total; idx++) {
      const start = idx * CHUNK;
      const end = Math.min(start + CHUNK, size);
      const target =
        url +
        "?path=" +
        encodeURIComponent(rel) +
        "&index=" +
        String(idx) +
        "&total=" +
        String(total) +
        "&size=" +
        String(size) +
        "&upload_id=" +
        encodeURIComponent(ctl.id);
      const r = await send(target, blob.slice(start, end), (loaded) => progression(start + loaded), ctl);
      if (!r.ok) {
        if (r.status !== 401) removeChunks(rel, ctl.id);
        return r;
      }
    }
    return { ok: true, status: 200, data: { done: true } };
  }

  /** Space pre-check: the whole import or nothing; route absent or unreachable = accepted (the server stays the authority). */
  async function precheck(
    items: readonly ImportItem[],
    totalBytes: number,
    ctl: ImportControl,
  ): Promise<{ fits: boolean; message?: string }> {
    const body = {
      total_bytes: totalBytes,
      files:
        items.length <= PRECHECK_MAX ? items.map((it) => ({ path: it.rel, size: it.file.size || 0 })) : [],
    };
    ctl.fetchAbort = typeof AbortController !== "undefined" ? new AbortController() : null;
    const r = await dep.http.request(
      "/api/sandbox/upload-precheck",
      { method: "POST", signal: ctl.fetchAbort?.signal ?? null },
      { json: body, schema: precheckSchema },
    );
    ctl.fetchAbort = null;
    // Failure or unreadable reply (logged by the client): the import goes ahead, the server stays the authority.
    if (r.type !== "ok") return { fits: true };
    const d = r.value;
    if (d.fits !== false) return { fits: true };
    const limitText =
      d.reason === "remaining"
        ? t("editor:import.remaining", { size: formatBytes(d.allowed_bytes) })
        : t("editor:import.limit", { size: formatBytes(d.allowed_bytes), pct: String(d.max_pct) });
    return {
      fits: false,
      message: t("editor:import.refused", { size: formatBytes(d.needed_bytes), reason: limitText }),
    };
  }

  function hideBar(delayMs: number): void {
    const seq = ++hideSeq;
    const hide = (): void => {
      if (seq !== hideSeq) return;
      update({ active: false });
    };
    if (!delayMs) hide();
    else setTimeout(hide, delayMs);
  }

  // Imports are serialized: two simultaneous drops do not share the progress bar.
  function enqueue(prepare: (ctl: ImportControl) => ImportList | Promise<ImportList>, folder: string) {
    const ep = epoch;
    const run = file.then(() => {
      if (ep !== epoch) return undefined;
      return execute(prepare, folder);
    });
    file = run.catch((err: unknown) => log.debug("[editor] queued upload failed:", err));
    return run;
  }

  function uploadFilesToSandbox(entry: FileList | readonly File[] | null | undefined, folder: string) {
    if (!entry) return Promise.resolve();
    // Immediate copy: the next click on "Import" empties the <input>'s FileList.
    const copy = Array.from(entry);
    if (copy.length === 0) return Promise.resolve();
    return enqueue(() => copy, folder);
  }

  function uploadDroppedEntries(entries: readonly FileSystemEntry[] | null | undefined, folder: string) {
    const list = Array.from(entries ?? []);
    if (list.length === 0) return Promise.resolve();
    return enqueue((ctl) => collectEntries(list, ctl), folder);
  }

  async function execute(
    prepare: (ctl: ImportControl) => ImportList | Promise<ImportList>,
    folder: string,
  ): Promise<void> {
    const ctl: ImportControl = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      cancelled: false,
      xhr: null,
      fetchAbort: null,
    };
    current = ctl;
    ++hideSeq;
    uploadProgress.value = {
      ...emptyProgress(),
      active: true,
      phase: "prepare",
      current_file: t("editor:import.analyzing"),
    };
    try {
      const list = await prepare(ctl);
      if (ctl.cancelled) {
        hideBar(0);
        dep.showToast(t("editor:import.cancelled"), "info");
        return;
      }
      await importer(list, folder, ctl);
    } finally {
      if (current === ctl) current = null;
    }
  }

  function refreshEditor(): void {
    const ed = dep.editor();
    if (ed?.loadSandboxFiles) void ed.loadSandboxFiles();
    if (ed?.checkExternalModsSoon) void ed.checkExternalModsSoon(0);
  }

  async function importer(list: ImportList, folder: string, ctl: ImportControl): Promise<void> {
    if (list.length === 0) {
      hideBar(0);
      return;
    }
    const items: ImportItem[] = isPathList(list)
      ? list.map((x) => ({ file: x.file, rel: (folder ? folder + "/" : "") + (x.path || x.file.name) }))
      : list.map((f) => ({
          file: f,
          rel: (folder ? folder + "/" : "") + (f.webkitRelativePath || f.name),
        }));

    let totalBytes = 0;
    const small: ImportItem[] = [];
    const large: ImportItem[] = [];
    for (const it of items) {
      const size = it.file.size || 0;
      totalBytes += size;
      (size > SMALL_MAX ? large : small).push(it);
    }

    update({ phase: "prepare", total_files: items.length, current_file: t("editor:import.checking_space") });
    const pre = await precheck(items, totalBytes, ctl);
    if (ctl.cancelled) {
      hideBar(0);
      dep.showToast(t("editor:import.cancelled"), "info");
      return;
    }
    if (!pre.fits) {
      hideBar(0);
      dep.showToast(pre.message ?? t("editor:import.failed"), "error");
      return;
    }

    uploadProgress.value = { ...emptyProgress(), active: true, phase: "upload", total_files: items.length };
    let bytesBefore = 0;
    let saved = 0;
    let skippedCount = 0;
    let no401 = true;
    let quota = false;
    const percent = (done: number): void => {
      if (totalBytes <= 0) return;
      update({ pct: Math.min(99, Math.round((done / totalBytes) * 100)) });
    };
    const counters = (): void =>
      update({
        files_done: Math.min(saved + skippedCount, items.length),
        skipped: skippedCount,
        pct: totalBytes > 0 ? Math.min(99, Math.round((bytesBefore / totalBytes) * 100)) : 99,
      });
    const stop = (): boolean => !no401 || quota || ctl.cancelled;

    const batches: ImportItem[][] = [];
    let current: ImportItem[] = [];
    let bytesCurrent = 0;
    for (const it of small) {
      const itemSize = it.file.size || 0;
      if (current.length && (bytesCurrent + itemSize > BATCH_BYTES || current.length >= BATCH_FILES)) {
        batches.push(current);
        current = [];
        bytesCurrent = 0;
      }
      current.push(it);
      bytesCurrent += itemSize;
    }
    if (current.length) batches.push(current);

    for (const batch of batches) {
      if (stop()) break;
      const fd = new FormData();
      let bytesBatch = 0;
      for (const it of batch) {
        fd.append("files", it.file);
        fd.append("paths", it.rel);
        bytesBatch += it.file.size || 0;
      }
      update({ current_file: batch[0]?.rel ?? "" });
      const before = bytesBefore;
      const r = await send(
        "/api/sandbox/upload",
        fd,
        (loaded) => percent(before + Math.min(loaded, bytesBatch)),
        ctl,
      );
      if (r.aborted) break;
      bytesBefore += bytesBatch;
      if (r.status === 401) {
        no401 = false;
        break;
      }
      const data = r.data && typeof r.data === "object" ? (r.data as Record<string, unknown>) : null;
      if (r.ok && data) {
        saved += toNumber(data["saved"]);
        const skippedList = Array.isArray(data["skipped"]) ? (data["skipped"] as unknown[]) : [];
        skippedCount += skippedList.length;
        // Quota full on a batch: 200 with the refusals in `skipped`; the following batches no longer leave.
        if (skippedList.some((x) => !!x && (x as { reason?: unknown }).reason === "quota_exceeded"))
          quota = true;
      } else {
        skippedCount += batch.length;
      }
      counters();
    }

    for (const g of large) {
      if (stop()) break;
      const bytes = g.file.size || 0;
      update({ current_file: g.rel });
      const before = bytesBefore;
      const r = await sendInChunks(
        "/api/sandbox/upload-chunk",
        g.file,
        g.rel,
        (done) => percent(before + done),
        ctl,
      );
      if (r.aborted) break;
      bytesBefore += bytes;
      if (r.status === 401) {
        no401 = false;
        break;
      }
      if (r.ok) saved += 1;
      else {
        skippedCount += 1;
        if (r.status === 413) quota = true;
      }
      counters();
    }

    if (!no401) {
      hideBar(0);
      dep.handleSessionExpired();
      return;
    }
    if (ctl.cancelled) {
      hideBar(0);
      refreshEditor();
      dep.showToast(t("editor:import.cancelled_after", { count: saved }), "info");
      return;
    }
    update({ pct: 100 });
    hideBar(600);
    refreshEditor();
    if (saved === 0) {
      dep.showToast(quota ? t("editor:import.quota_refused") : t("editor:import.nothing_imported"), "error");
    } else if (skippedCount > 0 || quota) {
      const notSent = items.length - saved - skippedCount;
      dep.showToast(
        t(quota ? "editor:import.partial_quota" : "editor:import.partial", {
          imported: saved,
          skipped: skippedCount + Math.max(0, notSent),
        }),
        "error",
      );
    } else {
      dep.showToast(t("editor:import.imported", { count: saved }));
    }
  }

  /** Recursive walk of the dropped entries (the tree structure is kept); a cancelled import stops it. */
  function collectEntries(entries: readonly FileSystemEntry[], ctl: ImportControl): Promise<PathedFile[]> {
    const out: PathedFile[] = [];
    let lastShown = 0;
    const show = (): void => {
      if (out.length - lastShown < 50) return;
      lastShown = out.length;
      update({ total_files: out.length });
    };
    const read = (entry: FileSystemEntry, prefix: string): Promise<void> =>
      new Promise((resolve) => {
        if (ctl.cancelled) {
          resolve();
          return;
        }
        if (entry.isFile) {
          (entry as FileSystemFileEntry).file(
            (f) => {
              out.push({ file: f, path: prefix + entry.name });
              show();
              resolve();
            },
            () => resolve(),
          );
        } else if (entry.isDirectory) {
          const reader = (entry as FileSystemDirectoryEntry).createReader();
          let kids: FileSystemEntry[] = [];
          const batch = (): void => {
            if (ctl.cancelled) {
              resolve();
              return;
            }
            reader.readEntries(
              (page) => {
                if (!page.length) {
                  void Promise.all(kids.map((c) => read(c, prefix + entry.name + "/"))).then(() => resolve());
                  return;
                }
                kids = kids.concat(page);
                batch();
              },
              () => resolve(),
            );
          };
          batch();
        } else resolve();
      });
    return Promise.all(entries.map((e) => read(e, ""))).then(() => out);
  }

  /** Drop on the explorer background: OS folders, flat files, or internal paths brought back to the root. */
  function handleExplorerDrop(event: DragEvent): void {
    explorerDragOver.value = false;
    if (wasDropHandled(200)) return;
    const dt = event.dataTransfer;
    if (!dt) return;
    // Entries read at once: the DataTransfer is invalidated when the handler returns.
    const entries: FileSystemEntry[] = [];
    if (dt.items?.length && typeof DataTransferItem !== "undefined") {
      for (const it of dt.items) {
        if (it.kind !== "file") continue;
        const e = it.webkitGetAsEntry?.();
        if (e) entries.push(e);
      }
    }
    if (entries.length) {
      void uploadDroppedEntries(entries, "");
      return;
    }
    if (dt.files?.length) {
      void uploadFilesToSandbox(dt.files, "");
      return;
    }
    const ed = dep.editor();
    for (const p of draggedPaths(dt)) if (p && p.indexOf("/") > 0) void ed?.moveItem(p, "");
  }

  function dragEnd(): void {
    explorerDragOver.value = false;
  }

  attachImporter({ files: uploadFilesToSandbox, entries: uploadDroppedEntries });

  return {
    explorerDragOver,
    uploadProgress,
    onExplorerDragOver,
    onExplorerDragLeave,
    cancelSandboxUpload,
    uploadFilesToSandbox,
    handleExplorerDrop,
    dragEnd,
  };
}
