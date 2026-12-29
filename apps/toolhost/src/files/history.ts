// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/history.ts — history of files modified during a session: same files, same lock and same entries as the Python services that share it. */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { Dirent } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

import {
  estDict,
  estErreurValeur,
  HttpError,
  isDecodeError,
  isErrno,
  journalDe,
  localStamp,
  nowSeconds,
  parseStoredJson,
  UTF8,
  warnThrottled,
  warnUnlessMissing,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { inUserDb } from "@elpis/config";
import { VerrouFichier, VerrouOccupe } from "@elpis/locks";
import { parseHistoryIndex, parseSessionMeta } from "./history-schema";
import type { HistoryEntry, HistoryIndexView } from "./history-schema";

/** Beyond it: the version is noted, its content is not kept. */
export const MAX_FILE = 5 * 1024 * 1024;
/** Per file and per session (the original stays). */
export const MAX_VERSIONS = 100;
export const KEEP_SESSIONS = 3;
export const USER_CAP = 300 * 1024 * 1024;
const LOCK_TIMEOUT_MS = 5_000;

/** `APP_FILE_HISTORY_DIR` (read at each call), else `<data>/user_db/file_history`: a folder of this account alone (created 0700, brought back to 0700 when it owns it), refused otherwise. */
export function historyRoot(): string {
  const root = process.env["APP_FILE_HISTORY_DIR"] || inUserDb("file_history");
  let st = null;
  try {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    st = lstatSync(root);
    if (st.isDirectory() && st.uid === process.geteuid?.() && st.mode & 0o7077) {
      chmodSync(root, 0o700);
      st = lstatSync(root);
    }
  } catch (e) {
    journalDe("file_history").warn(`[file_history] ${root} unusable: ${(e as Error).message}`);
  }
  if (st === null || !st.isDirectory() || st.uid !== process.geteuid?.() || st.mode & 0o077) {
    journalDe("file_history").warn(
      `[file_history] ${root} refused: it must be a folder of this account, closed to the other accounts`,
    );
    throw new HttpError(503, "File history unavailable. Ask your administrator.");
  }
  return root;
}

export function accountDir(uid: number): string {
  return path.join(historyRoot(), String(Math.trunc(uid)));
}

/** A file read as strict UTF-8 text, or `null` when it is absent; any other failure is thrown for the caller to decide. */
function readTextOrNull(p: string): string | null {
  try {
    return UTF8.strict.decode(readFileSync(p));
  } catch (e) {
    if (isErrno(e, "ENOENT")) return null;
    throw e;
  }
}

/** The text is not JSON, not valid UTF-8, or has an integer too long: unreadable, as opposed to a failure of the disk. */
const isUnreadable = (e: unknown): boolean =>
  estErreurValeur(e) || isDecodeError(e) || e instanceof SyntaxError;

/** A readable entry: the parsed value decides, the raw one (and its raw `versions`) is what is completed and rewritten. */
interface ReadEntry {
  readonly parsed: HistoryEntry;
  readonly raw: Dict;
  readonly rawVersions: unknown[];
}
/** An index decoded twice: `raw` (lossless, the only thing rewritten or forwarded), and its readable entries by path. */
interface IndexRead {
  readonly raw: Dict;
  readonly entries: ReadonlyMap<string, ReadEntry>;
  readonly unreadable: HistoryIndexView["unreadable"];
}
type IndexState =
  | { readonly state: "ok"; readonly index: IndexRead }
  | { readonly state: "absent" }
  | { readonly state: "unreadable" }
  | { readonly state: "failed"; readonly error: unknown };

function readIndex(p: string): IndexState {
  let text: string | null;
  let raw: unknown;
  let view: HistoryIndexView | null;
  try {
    text = readTextOrNull(p);
    if (text === null) return { state: "absent" };
    raw = parseStoredJson(text);
    view = parseHistoryIndex(raw);
  } catch (e) {
    return isUnreadable(e) ? { state: "unreadable" } : { state: "failed", error: e };
  }
  if (view === null || !estDict(raw)) return { state: "unreadable" };
  const entries = new Map<string, ReadEntry>();
  for (const [path, parsed] of view.entries) {
    const entry = raw[path];
    const rawVersions = estDict(entry) ? entry["versions"] : undefined;
    if (estDict(entry) && Array.isArray(rawVersions)) entries.set(path, { parsed, raw: entry, rawVersions });
  }
  return { state: "ok", index: { raw, entries, unreadable: view.unreadable } };
}

const emptyIndex = (): IndexRead => ({ raw: {}, entries: new Map(), unreadable: [] });

/** Name of an error class, for a warning that must not carry the message. */
const describeName = (e: unknown): string => (e instanceof Error ? e.name : "non-error");

/** One warning for the entries skipped by a read (their paths and the first problem inside each, never a value). */
function warnSkippedEntries(index: IndexRead): void {
  if (index.unreadable.length === 0) return;
  const shown = index.unreadable.slice(0, 5).map((u) => `${u.path} (${u.at})`);
  const more =
    index.unreadable.length > shown.length ? ` +${index.unreadable.length - shown.length} more` : "";
  warnThrottled("[files] history entries skipped", new Error(shown.join(", ") + more));
}

/** The index for a reader: an index that cannot be read serves an empty list, with a warning; unreadable entries are skipped with a warning. */
function indexForReading(p: string): IndexRead {
  const s = readIndex(p);
  if (s.state === "ok") {
    warnSkippedEntries(s.index);
    return s.index;
  }
  if (s.state === "unreadable") warnThrottled("[files] history index unreadable", new Error(p));
  else if (s.state === "failed")
    warnThrottled("[files] history index not read", new Error(`${p}: ${describeName(s.error)}`));
  return emptyIndex();
}

/** An index that cannot be read is moved to a name that does not exist yet (`index.json.unreadable`, then `.1`, `.2`…), never over an earlier copy; the file is linked under the new name before the old one is removed. A failure is thrown. */
function setIndexAside(p: string): void {
  for (let n = 0; n < 1000; n++) {
    const target = n === 0 ? `${p}.unreadable` : `${p}.unreadable.${n}`;
    try {
      linkSync(p, target);
    } catch (e) {
      if (isErrno(e, "EEXIST")) continue;
      throw e;
    }
    unlinkSync(p);
    journalDe("file_history").error(`[file_history] ${p} unreadable, set aside as ${target}`);
    return;
  }
  throw new Error("no free name to set the unreadable index aside");
}

/** The index a write starts from: the file, an empty one when absent, an empty one after the unreadable file was set aside; any disk failure throws. */
function indexForWriting(p: string): IndexRead {
  const s = readIndex(p);
  if (s.state === "ok") {
    warnSkippedEntries(s.index);
    return s.index;
  }
  if (s.state === "failed") throw s.error;
  if (s.state === "unreadable") setIndexAside(p);
  return emptyIndex();
}

/** `_write_json`: JSON text to a temporary `<name>.<pid>.tmp`, then renamed over the file. */
function writeJson(p: string, data: unknown): void {
  mkdirSync(path.dirname(p), { recursive: true });
  const text = JSON.stringify(data);
  const tmp = path.join(path.dirname(p), `${path.basename(p)}.${process.pid}.tmp`);
  writeFileSync(tmp, text, "utf-8");
  renameSync(tmp, p);
}

/** `time.strftime("%Y%m%d-%H%M%S")` (local time) + 3 random bytes in hexadecimal. */
export function newSessionId(now: Date = new Date()): string {
  return `${localStamp(now)}-${randomBytes(3).toString("hex")}`;
}

/** `_user_lock`: lock elpis.verrou.v1.1 `<uid>/.lock`; past 5 s, goes on without it. */
async function withLock<T>(uid: number, f: () => Promise<T>): Promise<T> {
  const d = accountDir(uid);
  await mkdir(d, { recursive: true });
  const lock = new VerrouFichier(path.join(d, ".lock"), { delaiMs: LOCK_TIMEOUT_MS });
  try {
    await lock.acquerir();
  } catch (e) {
    if (!(e instanceof VerrouOccupe)) throw e;
  }
  try {
    return await f();
  } finally {
    await lock.rendre();
  }
}

/** `_sessions`: session folders of the account (links followed), sorted; `[]` when the folder does not read. */
export async function sessions(uid: number): Promise<string[]> {
  const d = accountDir(uid);
  let names: string[];
  try {
    names = await readdir(d);
  } catch (e) {
    warnUnlessMissing("[files] history sessions not listed", e);
    return [];
  }
  const dirs: string[] = [];
  for (const n of names) {
    try {
      if ((await stat(path.join(d, n))).isDirectory()) dirs.push(n);
    } catch {
      continue;
    }
  }
  return dirs.sort();
}

/** `_dir_size`: `os.walk` without following folder links, file sizes (links followed), errors ignored. */
async function dirSize(p: string): Promise<number> {
  let total = 0;
  let entries: Dirent[];
  try {
    entries = await readdir(p, { withFileTypes: true });
  } catch (e) {
    warnUnlessMissing("[files] history folder not measured", e);
    return 0;
  }
  for (const e of entries) {
    const filePath = path.join(p, e.name);
    if (e.isDirectory()) {
      total += await dirSize(filePath);
      continue;
    }
    try {
      const st = await stat(filePath);
      if (!(e.isSymbolicLink() && st.isDirectory())) total += st.size;
    } catch {
      continue;
    }
  }
  return total;
}

/** `shutil.rmtree(ignore_errors=True)`: a symbolic link is never removed. */
async function removeSession(uid: number, sid: string): Promise<void> {
  const p = path.join(accountDir(uid), sid);
  try {
    if ((await lstat(p)).isSymbolicLink()) return;
    await rm(p, { recursive: true, force: true });
  } catch (e) {
    warnUnlessMissing("[files] history session not removed", e);
    return;
  }
}

/** `_prune`: keeps the last `KEEP_SESSIONS` (the current one included), then removes the oldest ones past the cap. */
export async function prune(uid: number, keep: string): Promise<void> {
  let older = (await sessions(uid)).filter((s) => s !== keep);
  for (const s of older.slice(0, Math.max(0, older.length - (KEEP_SESSIONS - 1))))
    await removeSession(uid, s);
  older = (await sessions(uid)).filter((s) => s !== keep);
  while (older.length > 0 && (await dirSize(accountDir(uid))) > USER_CAP)
    await removeSession(uid, older.shift() as string);
}

async function startUnlocked(uid: number): Promise<string> {
  const sid = newSessionId();
  writeJson(path.join(accountDir(uid), "session.json"), {
    id: sid,
    started: Date.now() / 1000,
  });
  await prune(uid, sid);
  return sid;
}

/** `session.json` read both ways: the id that parsed, and `started` as written (forwarded as is when it parses). */
function readSession(uid: number): { id: string | null; started: unknown } {
  const p = path.join(accountDir(uid), "session.json");
  let raw: unknown;
  let meta;
  try {
    const text = readTextOrNull(p);
    if (text === null) return { id: null, started: null };
    raw = parseStoredJson(text);
    meta = parseSessionMeta(raw);
  } catch (e) {
    warnThrottled("[files] history session file not read", new Error(`${p}: ${describeName(e)}`));
    return { id: null, started: null };
  }
  if (meta.badKeys.length)
    warnThrottled("[files] history session file keys refused", new Error(`${p}: ${meta.badKeys.join(",")}`));
  const started = meta.startedValid && estDict(raw) && Object.hasOwn(raw, "started") ? raw["started"] : null;
  return { id: meta.id, started };
}

/** `start_session` (at login): new session, old ones pruned; a failure is logged and returns an id that is never written. */
export async function startSession(uid: number): Promise<string> {
  try {
    return await withLock(uid, () => startUnlocked(uid));
  } catch (e) {
    journalDe("file_history").error({ err: e }, `[file_history] start_session uid=${uid}`);
    return newSessionId();
  }
}

/** `_current_unlocked`: to call with the lock held (it is not reentrant). */
async function currentUnlocked(uid: number): Promise<string> {
  return readSession(uid).id ?? startUnlocked(uid);
}

/** `current_session`: the recorded session, else one created under the lock. */
export async function currentSession(uid: number): Promise<string> {
  const sid = readSession(uid).id;
  if (sid !== null) return sid;
  return withLock(uid, () => currentUnlocked(uid));
}

/** Known sources of a write; any other becomes `other`. */
export const SOURCES: readonly string[] = [
  "editor",
  "assistant",
  "replace",
  "upload",
  "restore",
  "git",
  "shell",
  "other",
];

/** Existing file too large to be kept (`TOO_BIG`). */
export const TOO_BIG: unique symbol = Symbol("TOO_BIG");
/** Existing file whose previous content could not be read (`UNKNOWN`). */
export const UNKNOWN: unique symbol = Symbol("UNKNOWN");
/** Content of a version: bytes, `null` (absent or removed), or one of the markers. */
export type HistoryContent = Uint8Array | null | typeof TOO_BIG | typeof UNKNOWN;

/** `norm_rel`: POSIX key without a leading `/`, `./` or `work/`; `..` refused (`""`); `\\` stays a name character. */
export function normRel(rel: string | null | undefined): string {
  let s = (rel || "").trim();
  while (s.startsWith("/")) s = s.slice(1);
  const parts = s.split("/").filter((p) => p !== "" && p !== ".");
  if (parts[0] === "work") parts.shift();
  if (!parts.length || parts.includes("..")) return "";
  return parts.join("/");
}

/** `sha_of`: blob key of a content; `null` when it is absent, too large or unknown. */
export function shaOf(data: HistoryContent): string | null {
  if (data === null || typeof data === "symbol" || data.length > MAX_FILE) return null;
  return createHash("sha256").update(data).digest("hex");
}

function sessionDir(uid: number, sid: string): string {
  return path.join(accountDir(uid), sid);
}

/** Head of a content deflated once to tell whether it compresses at all. */
const SAMPLE_BYTES = 64 * 1024;

/** zlib level 6, or level 0 (stored blocks, still zlib) when the head does not shrink: an image or an archive is not compressed for nothing. */
function blobLevel(data: Uint8Array): number {
  const head = data.subarray(0, SAMPLE_BYTES);
  return deflateSync(head, { level: 1 }).length >= head.length * 0.95 ? 0 : 6;
}

/** `_store_blob`: zlib content under its sha256, written once (temporary file then replacement). */
function storeBlob(sdir: string, data: Uint8Array): string {
  const sha = createHash("sha256").update(data).digest("hex");
  const p = path.join(sdir, "blobs", sha);
  if (!existsSync(p)) {
    mkdirSync(path.dirname(p), { recursive: true });
    const tmp = path.join(path.dirname(p), `${sha}.${process.pid}.tmp`);
    writeFileSync(tmp, deflateSync(data, { level: blobLevel(data) }));
    renameSync(tmp, p);
  }
  return sha;
}

/** `_snap`: `{exists, sha, size}` (+ `unknown` or `too_big`), the blob is kept on the way. */
function snapshot(sdir: string, data: HistoryContent): Dict {
  if (data === null) return { exists: false, sha: null, size: 0 };
  if (data === UNKNOWN) return { exists: true, sha: null, size: -1, unknown: true };
  if (data === TOO_BIG || data.length > MAX_FILE) return { exists: true, sha: null, size: -1, too_big: true };
  return { exists: true, sha: storeBlob(sdir, data), size: data.length };
}

/** `get_blob`: content of a version (sessions from newest to oldest); `null` when the name is forged or the blob unreadable. */
export async function getBlob(uid: number, sha: unknown): Promise<Buffer | null> {
  if (typeof sha !== "string" || !/^[0-9a-f]{64}$/u.test(sha)) return null;
  for (const s of (await sessions(uid)).reverse()) {
    const p = path.join(sessionDir(uid, s), "blobs", sha);
    try {
      if (!(await stat(p)).isFile()) continue;
    } catch {
      continue;
    }
    try {
      return inflateSync(await readFile(p));
    } catch (e) {
      warnUnlessMissing("[files] history blob unreadable", e);
      return null;
    }
  }
  return null;
}

function stampSnapshot(c: Dict, source: string, ts = nowSeconds()): void {
  c["ts"] = ts;
  c["source"] = source;
}

/** `index[key] = entry` as an own key, `__proto__` included: a file may bear any name. */
function setEntry(index: Dict, key: string, entry: unknown): void {
  Object.defineProperty(index, key, { value: entry, writable: true, enumerable: true, configurable: true });
}

/** Last version of a path as a snapshot: the version, else the original when there is none. */
const lastSnapshot = (e: HistoryEntry): { sha: string | null; exists: boolean } =>
  e.versions.at(-1) ?? e.original;

/** A write the index cannot take: its entry is there but unreadable, and is left as it is. */
class UnreadableEntry extends Error {}

/** One write of a path, as `record_write` takes it. */
export interface HistoryWrite {
  readonly rel: string;
  readonly before: HistoryContent;
  readonly after: HistoryContent;
  /** When the file was written (seconds), if it is noted later; else when it is noted. */
  readonly ts?: number;
}

/** One write noted in an index already read: the entry is read through its schema, but it is the raw entry that is completed. */
function noteIn(
  index: IndexRead,
  sdir: string,
  key: string,
  before: HistoryContent,
  after: HistoryContent,
  src: string,
  ts = nowSeconds(),
): void {
  const read = index.entries.get(key);
  let rawEntry: Dict;
  let versions: unknown[];
  let lastSha: string | null | undefined;
  if (read === undefined) {
    if (Object.hasOwn(index.raw, key)) throw new UnreadableEntry("history entry unreadable, left as it is");
    versions = [];
    rawEntry = { original: snapshot(sdir, before), versions, created: nowSeconds() };
    lastSha = undefined;
  } else {
    rawEntry = read.raw;
    versions = read.rawVersions;
    const previous = lastSnapshot(read.parsed);
    const beforeSnap = snapshot(sdir, before);
    const beforeSha = beforeSnap["sha"];
    if ((beforeSha !== null && beforeSha !== previous.sha) || (before === null && previous.exists)) {
      stampSnapshot(beforeSnap, "other", ts);
      versions.push(beforeSnap);
      lastSha = typeof beforeSha === "string" ? beforeSha : null;
    } else lastSha = read.parsed.versions.at(-1)?.sha;
  }
  const ver = snapshot(sdir, after);
  const sameAsLast = lastSha !== undefined && lastSha === ver["sha"] && ver["sha"] !== null;
  if (!sameAsLast) {
    stampSnapshot(ver, src, ts);
    versions.push(ver);
    if (versions.length > MAX_VERSIONS)
      rawEntry["versions"] = [versions[0], ...versions.slice(-(MAX_VERSIONS - 1))];
  }
  setEntry(index.raw, key, rawEntry);
}

/** `record_write` of several paths under the account lock (current session held): the index is read once and written once if a path was noted, and again before a path written twice; an unreadable entry is skipped alone, any other failure keeps what was noted before it. */
function noteWrites(
  uid: number,
  batch: readonly (readonly [string, HistoryWrite])[],
  src: string,
  sid: string,
): void {
  const sdir = sessionDir(uid, sid);
  const idxP = path.join(sdir, "index.json");
  let index = indexForWriting(idxP);
  const notes = new Set<string>();
  for (const [key, { rel, before, after, ts }] of batch) {
    if (notes.has(key)) {
      writeJson(idxP, index.raw);
      index = indexForWriting(idxP);
      notes.clear();
    }
    try {
      noteIn(index, sdir, key, before, after, src, ts);
      notes.add(key);
    } catch (e) {
      if (!(e instanceof UnreadableEntry)) {
        if (notes.size) writeJson(idxP, index.raw);
        throw e;
      }
      journalDe("file_history").error({ err: e }, `[file_history] record_write uid=${uid} path=${rel}`);
    }
  }
  if (notes.size) writeJson(idxP, index.raw);
}

/** `record_write` of several writes at once (an upload): `before` is the original of the first write of the session, `after` the written content (`null` = removal); never throws. */
export async function recordWrites(
  uid: number | null,
  writes: readonly HistoryWrite[],
  source = "other",
): Promise<void> {
  const batch = writes.map((e) => [normRel(e.rel), e] as const).filter(([key]) => key);
  try {
    if (batch.length === 0 || uid === null) return;
    const src = SOURCES.includes(source) ? source : "other";
    await withLock(uid, async () => {
      const sid = await currentUnlocked(uid);
      noteWrites(uid, batch, src, sid);
    });
  } catch (e) {
    const paths =
      batch
        .slice(0, 5)
        .map(([, x]) => x.rel)
        .join(", ") + (batch.length > 5 ? ` +${batch.length - 5}` : "");
    journalDe("file_history").error({ err: e }, `[file_history] record_write uid=${uid} path=${paths}`);
  }
}

/** `record_write` : one write, as `recordWrites`. */
export async function recordWrite(
  uid: number | null,
  rel: string,
  before: HistoryContent,
  after: HistoryContent,
  source = "other",
): Promise<void> {
  await recordWrites(uid, [{ rel, before, after }], source);
}

/** `record_move`: a file (or a folder and its content) that is renamed keeps its history under its new name; an unreadable entry stays where it is. */
export async function recordMove(uid: number, oldPath: string, newPath: string): Promise<void> {
  try {
    const a = normRel(oldPath);
    const b = normRel(newPath);
    if (!a || !b || a === b) return;
    await withLock(uid, async () => {
      const sdir = sessionDir(uid, await currentUnlocked(uid));
      const idxP = path.join(sdir, "index.json");
      const index = indexForReading(idxP);
      let didMove = false;
      for (const k of Object.keys(index.raw)) {
        if (k !== a && !k.startsWith(a + "/")) continue;
        const nk = b + k.slice(a.length);
        const moved = index.entries.get(k);
        if (moved === undefined || Object.hasOwn(index.raw, nk)) continue;
        delete index.raw[k];
        setEntry(index.raw, nk, moved.raw);
        moved.raw["moved_from"] = k;
        didMove = true;
      }
      if (didMove) writeJson(idxP, index.raw);
    });
  } catch (e) {
    journalDe("file_history").error({ err: e }, `[file_history] record_move uid=${uid}`);
  }
}

/** Contents that entries of an index name. */
const contentsOf = (entries: unknown): Set<string> =>
  new Set(JSON.stringify(entries).match(/\b[0-9a-f]{64}\b/gu));

/** Forgets files in every session, with the contents that no other file has; a failure is thrown. */
export async function forgetFiles(uid: number, isGone: (file: string) => boolean): Promise<void> {
  await withLock(uid, async () => {
    for (const sid of await sessions(uid)) {
      const sdir = sessionDir(uid, sid);
      const { raw } = indexForReading(path.join(sdir, "index.json"));
      const gone = Object.keys(raw).filter(isGone);
      if (!gone.length) continue;
      const contents = contentsOf(gone.map((file) => raw[file]));
      for (const file of gone) delete raw[file];
      writeJson(path.join(sdir, "index.json"), raw);
      const kept = contentsOf(raw);
      for (const sha of contents)
        if (!kept.has(sha)) await rm(path.join(sdir, "blobs", sha), { force: true });
    }
  });
}

/** `session_info`: current session, start, files noted (last written first); the timestamps and the source are those of the raw decode. */
export async function sessionInfo(uid: number): Promise<Dict> {
  const sid = await currentSession(uid);
  const meta = readSession(uid);
  const index = indexForReading(path.join(sessionDir(uid, sid), "index.json"));
  const files: { info: Dict; sortKey: number }[] = [];
  for (const k of Object.keys(index.raw)) {
    const read = index.entries.get(k);
    if (read === undefined) continue;
    const last = read.parsed.versions.at(-1);
    const rawLast = read.rawVersions.at(-1);
    files.push({
      info: {
        path: k,
        versions: read.parsed.versions.length,
        original_exists: read.parsed.original.exists,
        deleted: last !== undefined && !last.exists,
        last_ts: estDict(rawLast) ? (rawLast["ts"] ?? null) : null,
        last_source: estDict(rawLast) ? (rawLast["source"] ?? null) : null,
      },
      sortKey: -(last?.ts ?? 0),
    });
  }
  files.sort((x, y) => x.sortKey - y.sortKey);
  return { session: sid, started: meta.started, files: files.map((f) => f.info) };
}

/** `file_entry`: the entry of the file in the current session, with `path` added; `null` when absent or unreadable. */
export async function fileEntry(uid: number, rel: string): Promise<Dict | null> {
  const key = normRel(rel);
  if (!key) return null;
  const index = indexForReading(path.join(sessionDir(uid, await currentSession(uid)), "index.json"));
  const read = index.entries.get(key);
  if (read === undefined) return null;
  return { ...read.raw, path: key };
}
