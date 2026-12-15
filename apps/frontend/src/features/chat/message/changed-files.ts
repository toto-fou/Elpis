// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/message/changed-files.ts — files changed by a turn: merging changes, +/− statistics (bounded LCS), unified diff, per-message state, downloads. */
import type * as Vue from "vue";
import type { Ref } from "vue";

import { canonPath } from "../../../utils/pure-utils.ts";
import { decodeText } from "../../editor/reading.ts";
import { downloadLink, startDownload } from "../../editor/download.ts";
import type { ChangedFile, DiffLine } from "./types.ts";
import type { HttpClient } from "../../../platform/http/client";
import { failureMessage } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";

export const MAX_DIFF_LINES = 2000;
const MAX_CELLS = 4000000;
const MAX_OUTPUT_LINES = 3000;
const SHA = /^[0-9a-f]{64}$/;
const CHANGES = ["created", "modified", "deleted", "moved"];

export interface Change {
  path: string;
  change: string;
  before: string | null;
  after: string | null;
  added?: number;
  removed?: number;
  from?: string;
}

export function splitLines(s: unknown): string[] {
  if (s == null) return [];
  const t = String(s).replace(/\r\n?/g, "\n");
  if (t === "") return [];
  const out = t.split("\n");
  // The final jump ends the last line; it does not open a new one.
  if (out.length > 1 && out[out.length - 1] === "") out.pop();
  return out;
}

function clean(e: unknown): Change | null {
  if (!e || typeof e !== "object") return null;
  const r = e as Record<string, unknown>;
  const path = canonPath(r.path as string);
  if (!path || path.length > 1024) return null;
  const o: Change = {
    path,
    change: CHANGES.includes(r.change as string) ? (r.change as string) : "modified",
    before: SHA.test((r.before as string) || "") ? (r.before as string) : null,
    after: SHA.test((r.after as string) || "") ? (r.after as string) : null,
  };
  if (Number.isInteger(r.added)) o.added = r.added as number;
  if (Number.isInteger(r.removed)) o.removed = r.removed as number;
  if (typeof r.from === "string") o.from = canonPath(r.from);
  return o;
}

/** Merges the changes of a new call into the message's list (created then deleted: disappears). */
export function mergeFiles(list: unknown, files: unknown): Change[] {
  const acc = new Map<string, Change>();
  for (const e of Array.isArray(list) ? list : []) {
    const c = clean(e);
    if (c) acc.set(c.path, c);
  }
  for (const raw of (Array.isArray(files) ? files : []).slice(0, 200)) {
    const e = clean(raw);
    if (!e) continue;
    const prev = acc.get(e.path);
    if (!prev) {
      if (acc.size < 200) acc.set(e.path, e);
      continue;
    }
    if (prev.change === "created" && e.change === "deleted") {
      acc.delete(e.path);
      continue;
    }
    const m: Change = { ...prev, after: e.after };
    delete m.added;
    delete m.removed;
    if (prev.change === "created") m.change = "created";
    else if (e.change === "deleted") m.change = "deleted";
    else if (prev.change === "deleted") m.change = "modified";
    acc.set(e.path, m);
  }
  return Array.from(acc.values());
}

/** Added and removed lines (LCS); beyond MAX_DIFF_LINES, a coarse delta. */
export function diffStats(
  before: unknown,
  after: unknown,
): { additions: number; deletions: number; tooLarge: boolean } {
  const A = splitLines(before);
  const B = splitLines(after);
  const n = A.length;
  const m = B.length;
  if (n === m && A.every((l, i) => l === B[i])) return { additions: 0, deletions: 0, tooLarge: false };
  if (n > MAX_DIFF_LINES || m > MAX_DIFF_LINES)
    return { additions: Math.max(0, m - n), deletions: Math.max(0, n - m), tooLarge: true };
  const W = m + 1;
  const dp = new Int32Array((n + 1) * W);
  for (let i = n - 1; i >= 0; i--) {
    const Ai = A[i];
    const line = i * W;
    const nextLine = (i + 1) * W;
    for (let j = m - 1; j >= 0; j--) {
      if (Ai === B[j]) dp[line + j] = (dp[nextLine + j + 1] ?? 0) + 1;
      else {
        const d = dp[nextLine + j] ?? 0;
        const r = dp[line + j + 1] ?? 0;
        dp[line + j] = d > r ? d : r;
      }
    }
  }
  let i = 0;
  let j = 0;
  let additions = 0;
  let deletions = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      i++;
      j++;
    } else if ((dp[(i + 1) * W + j] ?? 0) >= (dp[i * W + j + 1] ?? 0)) {
      deletions++;
      i++;
    } else {
      additions++;
      j++;
    }
  }
  return { additions: additions + (m - j), deletions: deletions + (n - i), tooLarge: false };
}

type Op = [type: " " | "-" | "+", ia: number, ib: number];

/** Unified diff with `context` lines of context (merged hunks), capped in rendered lines. */
export function unifiedDiff(
  before: unknown,
  after: unknown,
  context?: number | null,
): { lines: DiffLine[]; truncated: boolean; additions: number; deletions: number } {
  const C = context == null ? 3 : context;
  const a = splitLines(before);
  const b = splitLines(after);
  let top = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  let ea = a.length - 1;
  let eb = b.length - 1;
  while (ea >= top && eb >= top && a[ea] === b[eb]) {
    ea--;
    eb--;
  }
  const A = a.slice(top, ea + 1);
  const B = b.slice(top, eb + 1);
  const ops: Op[] = [];
  for (let k = 0; k < top; k++) ops.push([" ", k, k]);
  if (A.length * B.length > MAX_CELLS) {
    A.forEach((_, k) => ops.push(["-", top + k, -1]));
    B.forEach((_, k) => ops.push(["+", -1, top + k]));
  } else {
    const N = A.length;
    const M = B.length;
    const W = M + 1;
    const dp = new Int32Array((N + 1) * W);
    const v = (k: number): number => dp[k] ?? 0;
    for (let i = N - 1; i >= 0; i--)
      for (let j = M - 1; j >= 0; j--)
        dp[i * W + j] =
          A[i] === B[j] ? v((i + 1) * W + j + 1) + 1 : Math.max(v((i + 1) * W + j), v(i * W + j + 1));
    let i = 0;
    let j = 0;
    while (i < N || j < M) {
      if (i < N && j < M && A[i] === B[j]) {
        ops.push([" ", top + i, top + j]);
        i++;
        j++;
      } else if (j >= M || (i < N && v((i + 1) * W + j) >= v(i * W + j + 1))) {
        ops.push(["-", top + i, -1]);
        i++;
      } else {
        ops.push(["+", -1, top + j]);
        j++;
      }
    }
  }
  for (let k = 1; ea + k < a.length; k++) ops.push([" ", ea + k, eb + k]);
  const out: DiffLine[] = [];
  let truncated = false;
  let adds = 0;
  let dels = 0;
  const change = ops.map((o) => o[0] !== " ");
  let k = 0;
  while (k < ops.length) {
    if (!change[k]) {
      k++;
      continue;
    }
    const s = Math.max(0, k - C);
    let e = k;
    while (e < ops.length) {
      if (change[e]) {
        e++;
        continue;
      }
      let n = e;
      while (n < ops.length && !change[n]) n++;
      if (n < ops.length && n - e <= 2 * C) {
        e = n;
        continue;
      }
      e = Math.min(ops.length, e + C);
      break;
    }
    let aLines = 0;
    let bLines = 0;
    let aStart: number | null = null;
    let bStart: number | null = null;
    for (let q = s; q < e; q++) {
      const o = ops[q] as Op;
      if (o[0] !== "+") {
        aLines++;
        if (aStart === null) aStart = o[1];
      }
      if (o[0] !== "-") {
        bLines++;
        if (bStart === null) bStart = o[2];
      }
    }
    out.push({
      t: "@",
      text:
        "@@ -" +
        ((aStart === null ? top : aStart) + (aLines ? 1 : 0)) +
        "," +
        aLines +
        " +" +
        ((bStart === null ? top : bStart) + (bLines ? 1 : 0)) +
        "," +
        bLines +
        " @@",
    });
    for (let q = s; q < e; q++) {
      const o = ops[q] as Op;
      if (o[0] === "+") adds++;
      else if (o[0] === "-") dels++;
      if (out.length >= MAX_OUTPUT_LINES) {
        truncated = true;
        continue;
      }
      out.push({ t: o[0], text: (o[0] === "+" ? b[o[2]] : a[o[1]]) ?? "" });
    }
    k = e;
  }
  return { lines: out, truncated, additions: adds, deletions: dels };
}

/** The pure changed-files API, grouped (vm harness of the legacy tests). */
export const elpisFilesChanged = Object.freeze({ mergeFiles, unifiedDiff, diffStats });

interface FileState {
  loading: boolean;
  error: string | null;
  computed: boolean;
  noStats: boolean;
  additions: number;
  deletions: number;
  tooLarge: boolean;
  open: boolean;
  lines: readonly DiffLine[] | null;
  truncated: boolean;
}

const DEFAULTS: Readonly<FileState> = Object.freeze({
  loading: false,
  error: null,
  computed: false,
  noStats: false,
  additions: 0,
  deletions: 0,
  tooLarge: false,
  open: false,
  lines: null,
  truncated: false,
});

interface Row {
  path: string;
  change: string;
  beforeSha: string | null;
  afterSha: string | null;
  added?: number | undefined;
  removed?: number | undefined;
  from: string | null;
  snapshot?: unknown;
}

interface MessageFiles {
  files_changed?: readonly unknown[] | null;
  _diffFiles?: Readonly<Record<string, unknown>> | null;
  _diffPath?: string | null;
  _diffBefore?: unknown;
  _diffStats?: Readonly<Record<string, { additions: number; deletions: number }>> | null;
}

interface MonacoModel {
  isDisposed(): boolean;
  getValue(): string;
}

interface FilesCtx {
  readonly http: HttpClient;
  showToast?: (message: string, type?: string) => void;
  readonly models?: Readonly<Record<string, MonacoModel | undefined>> | null;
  showToolDiff?: (path: string, before: string | null) => unknown;
}

interface FilesCard {
  resetDiffCardState(): void;
  diffFilesFor(msg: MessageFiles | null | undefined, msgIdx: number): ChangedFile[];
  hasDiffFiles(msg: MessageFiles | null | undefined): boolean;
  isDiffEditorEnabled(): boolean;
  onDiffRowClick(msgIdx: number, file: (ChangedFile & Partial<Row>) | null | undefined): Promise<void>;
  downloadOneFile(path: string): void;
  downloadAllFilesAsZip(paths: readonly string[]): Promise<void>;
}

function decoder(octets: Uint8Array): string {
  return decodeText(octets).text;
}

/** Same contract as the former `setupChatDiffCard(vue, refs, ctx)` in chat/_diff_card.js. */
export function createFileCards(
  vue: Pick<typeof Vue, "reactive">,
  refs: { settings?: Ref<{ enable_editor?: boolean } | null> },
  ctx: FilesCtx,
): FilesCard {
  const { reactive } = vue;
  const { http, showToast } = ctx;
  // Per-message state (index in the chat, purged on chat change).
  const diffCardState = reactive<Record<number, { files: Record<string, FileState> }>>({});

  function resetDiffCardState(): void {
    for (const k of Object.keys(diffCardState)) delete diffCardState[Number(k)];
  }

  // Always the reactive object, even just created: a write notifies the card that reads it.
  function state(msgIdx: number, path: string): FileState {
    const files = (diffCardState[msgIdx] ??= { files: {} }).files;
    return reactive((files[path] ??= { ...DEFAULTS }));
  }

  // History versions are immutable, so they are cached by fingerprint.
  const blobs = new Map<string, string>();
  async function blobText(sha: string | null): Promise<string | null> {
    if (!sha) return null;
    const known = blobs.get(sha);
    if (known !== undefined) return known;
    const res = await http.bytes("/api/sandbox/history/blob?sha=" + encodeURIComponent(sha));
    if (res.type !== "ok") return null;
    const text = decoder(new Uint8Array(await res.value.arrayBuffer()));
    if (blobs.size > 64) blobs.clear();
    blobs.set(sha, text);
    return text;
  }

  async function currentText(path: string): Promise<string | null> {
    try {
      const model = ctx.models?.[path];
      if (model && !model.isDisposed()) return model.getValue();
    } catch (err) {
      log.debug("[chat] editor model unavailable, falling back to download", err);
    }
    const res = await http.bytes("/api/sandbox/download?path=" + encodeURIComponent(path));
    return res.type === "ok" ? decoder(new Uint8Array(await res.value.arrayBuffer())) : null;
  }

  // Before: history, else the editor snapshot, empty for a created file; after: history, empty for a deleted file, else current.
  async function texts(f: Row): Promise<{ before: string | null; after: string | null }> {
    let before: string | null = null;
    let after: string | null = null;
    if (f.change === "created") before = "";
    else if (f.beforeSha) before = await blobText(f.beforeSha);
    if (before === null && typeof f.snapshot === "string") before = f.snapshot;
    if (f.change === "deleted") after = "";
    else if (f.afterSha) after = await blobText(f.afterSha);
    if (after === null && f.change !== "deleted") after = await currentText(f.path);
    return { before, after };
  }

  // Statistics computed off render (microtask): the template only reads.
  const programs = new Set<string>();
  function programmerStats(msgIdx: number, f: Row): void {
    const key = msgIdx + "|" + f.path;
    if (programs.has(key)) return;
    programs.add(key);
    void Promise.resolve().then(async () => {
      programs.delete(key);
      const fs = state(msgIdx, f.path);
      if (fs.computed || fs.loading) return;
      if (Number.isInteger(f.added)) {
        fs.additions = f.added as number;
        fs.deletions = f.removed || 0;
        fs.computed = true;
        return;
      }
      if (f.change === "moved") {
        fs.noStats = true;
        fs.computed = true;
        return;
      }
      fs.loading = true;
      try {
        const { before, after } = await texts(f);
        if (before === null || after === null || before.includes("\u0000") || after.includes("\u0000"))
          fs.noStats = true;
        else {
          const st = diffStats(before, after);
          fs.additions = st.additions;
          fs.deletions = st.deletions;
          fs.tooLarge = st.tooLarge;
        }
      } catch (e) {
        fs.error = (e instanceof Error && e.message) || t("chat:message.changed_files.calc_error");
      } finally {
        fs.loading = false;
        fs.computed = true;
      }
    });
  }

  function rows(msg: MessageFiles): Row[] {
    const out: Row[] = [];
    const seen = new Set<string>();
    for (const e of Array.isArray(msg.files_changed) ? msg.files_changed : []) {
      const c = clean(e);
      if (!c || seen.has(c.path)) continue;
      seen.add(c.path);
      out.push({
        path: c.path,
        change: c.change,
        beforeSha: c.before,
        afterSha: c.after,
        added: c.added,
        removed: c.removed,
        from: c.from || null,
        snapshot: msg._diffFiles ? msg._diffFiles[c.path] : undefined,
      });
    }
    let card = msg._diffFiles;
    if ((!card || !Object.keys(card).length) && msg._diffPath) card = { [msg._diffPath]: msg._diffBefore };
    const st = msg._diffStats || {};
    for (const p of Object.keys(card || {})) {
      const cp = canonPath(p);
      if (!cp || seen.has(cp)) continue;
      seen.add(cp);
      const bs = st[p];
      out.push({
        path: cp,
        change: "modified",
        beforeSha: null,
        afterSha: null,
        added: bs ? bs.additions : undefined,
        removed: bs ? bs.deletions : undefined,
        from: null,
        snapshot: card?.[p],
      });
    }
    return out;
  }

  function hasDiffFiles(msg: MessageFiles | null | undefined): boolean {
    if (!msg) return false;
    return (
      (Array.isArray(msg.files_changed) && msg.files_changed.length > 0) ||
      !!(msg._diffFiles && Object.keys(msg._diffFiles).length) ||
      !!msg._diffPath
    );
  }

  function diffFilesFor(msg: MessageFiles | null | undefined, msgIdx: number): ChangedFile[] {
    if (!msg) return [];
    return rows(msg).map((r) => {
      const fs0 = diffCardState[msgIdx]?.files[r.path] ?? null;
      if (!fs0 || !(fs0.computed || fs0.loading)) programmerStats(msgIdx, r);
      const fs = fs0 || DEFAULTS;
      const slash = r.path.lastIndexOf("/");
      return {
        ...r,
        from: r.from ?? undefined,
        name: slash >= 0 ? r.path.substring(slash + 1) : r.path,
        dir: slash >= 0 ? r.path.substring(0, slash) : "",
        loading: fs.loading,
        error: fs.error,
        computed: fs.computed,
        noStats: fs.noStats,
        additions: fs.additions,
        deletions: fs.deletions,
        tooLarge: fs.tooLarge,
        open: fs.open,
        lines: fs.lines,
        truncated: fs.truncated,
      };
    });
  }

  function isDiffEditorEnabled(): boolean {
    return !!refs.settings?.value?.enable_editor;
  }

  // Monaco diff if the editor is there and the file exists, else the expanded unified diff under the line.
  async function onDiffRowClick(
    msgIdx: number,
    file: (ChangedFile & Partial<Row>) | null | undefined,
  ): Promise<void> {
    if (!file) return;
    const fs = state(msgIdx, file.path);
    if (fs.open) {
      fs.open = false;
      return;
    }
    const editor = isDiffEditorEnabled() && typeof ctx.showToolDiff === "function";
    if (file.change === "moved") {
      if (editor) ctx.showToolDiff?.(file.path, null);
      return;
    }
    const { before, after } = await texts({
      path: file.path,
      change: file.change || "modified",
      beforeSha: file.beforeSha ?? null,
      afterSha: file.afterSha ?? null,
      from: file.from ?? null,
      snapshot: file.snapshot,
    });
    if (before === null) {
      showToast?.(t("chat:message.changed_files.no_previous"), "info");
      if (editor && file.change !== "deleted") ctx.showToolDiff?.(file.path, null);
      return;
    }
    if (editor && file.change !== "deleted") {
      ctx.showToolDiff?.(file.path, before);
      return;
    }
    if (after === null) {
      showToast?.(t("chat:message.changed_files.no_current"), "error");
      return;
    }
    if (before.includes("\u0000") || after.includes("\u0000")) {
      showToast?.(t("chat:message.changed_files.binary"), "info");
      return;
    }
    const d = unifiedDiff(before, after);
    fs.lines = Object.freeze(d.lines);
    fs.truncated = d.truncated;
    fs.open = true;
  }

  function downloadOneFile(path: string): void {
    if (!path) return;
    const url = "/api/sandbox/download?path=" + encodeURIComponent(path);
    try {
      downloadLink(url, path.split("/").pop() || "file");
    } catch {
      window.open(url, "_self");
    }
  }

  /** The files as one zip built by the server and saved by the browser in place. */
  async function downloadAllFilesAsZip(paths: readonly string[]): Promise<void> {
    if (!Array.isArray(paths) || paths.length === 0) return;
    const res = await startDownload(http, paths);
    const message = failureMessage(res, t("chat:message.changed_files.zip_failed"), { detail: true });
    if (message !== null) showToast?.(message, "error");
  }

  return {
    resetDiffCardState,
    diffFilesFor,
    hasDiffFiles,
    isDiffEditorEnabled,
    onDiffRowClick,
    downloadOneFile,
    downloadAllFilesAsZip,
  };
}
