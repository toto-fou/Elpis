// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/agent.ts — client of the agent of ONE sandbox (sandbox/agent_client.py): HTTP over `<P>/.elpis-agent/agent.sock` taken without following a link, started on demand, version checked, replies bounded and untrusted. */
import { createHash } from "node:crypto";
import { closeSync, createReadStream, readFileSync, statSync } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import type { Duplex } from "node:stream";
import path from "node:path";
import { setTimeout as dormir } from "node:timers/promises";

import { AGENT_RUN_DIR, agentDir, RELAY_DIR } from "@elpis/sandbox";
import type {
  AgentBac,
  ArchiveAgent,
  BacPourAgent,
  DonneesEnvoi,
  ErreurAgent,
  EtatBac,
  OptionsArchive,
  OptionsExtraction,
} from "@elpis/sandbox";
import {
  base64Strict,
  estDict,
  fixedText,
  journalDe,
  readEach,
  readOne,
  safeSlice,
  trimEndChars,
  warnNameOnly,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { nestedDeeperThan } from "@elpis/contracts";
import { grabSocket } from "@elpis/security";
import { Client } from "undici";
import type { Dispatcher } from "undici";
import type { z } from "zod";

import {
  appendResultSchema,
  archiveDoneSchema,
  archiveItemSchema,
  archiveStartSchema,
  changesBeginSchema,
  changedFileSchema,
  changesDoneSchema,
  clearResultSchema,
  errorFrameSchema,
  extractResultSchema,
  fsopResultSchema,
  gitResultSchema,
  grepDoneSchema,
  grepFilesItemSchema,
  grepItemSchema,
  helloSchema,
  jobCardSchema,
  jobKilledSchema,
  jobStartedSchema,
  jobsReplySchema,
  jobEventSchema,
  listDoneSchema,
  listEntrySchema,
  portsReplySchema,
  readManyDoneSchema,
  readManyItemSchema,
  readStatSchema,
  refusalSchema,
  statReplySchema,
  treeDoneSchema,
  treeFolderSchema,
  watchDoneSchema,
  writeResultSchema,
} from "./agent-frames-schema";
import type {
  TreeFolder,
  AppendResult,
  ArchiveDone,
  ArchiveEntry,
  ArchiveNote,
  ArchiveStart,
  ChangedFile,
  ChangesBegin,
  ChangesSummary,
  ClearResult,
  ErrorFrame,
  ExtractResult,
  FsopResult,
  GrepFileHit,
  GrepHit,
  GrepSummary,
  JobCard,
  JobEvent,
  JobKilled,
  JobStarted,
  ListEntry,
  ReadStat,
  RefusalExtras,
  StatEntry,
  WriteResult,
} from "./agent-frames-schema";

/** Delays (seconds); the tests can set them. */
export const agentSettings = {
  startupS: 10.0,
  /** A failed startup is remembered. */
  failureMemoryS: 30.0,
  /** `hello`, read included. */
  probeS: 2.0,
  /** Wait for the old agent to go away after a version relaunch request. */
  relaunchS: 5.0,
  /** One operation, streams included. */
  totalTimeoutS: 600.0,
  /** Silence tolerated while reading a reply. */
  idleTimeoutS: 60.0,
  /** Extraction of a whole /work. */
  archiveTimeoutS: 3600.0,
  /** Archive relayed as a stream (download, export). */
  streamTimeoutS: 6 * 3600.0,
};

export const SMALL = 1 << 16;
export const FRAME_D = 1 << 22;
export const FRAME_J = 1 << 18;
export const LINE_MAX = 1 << 15;
const HEADERS: Readonly<Record<string, string>> = { "accept-encoding": "identity" };
const PASSIVE: Readonly<Record<string, string>> = { "x-elpis-passive": "1" };

/** Refusal or failure of the agent: stable `code`, HTTP `status` (0 = transport), data of the refusal. */
export class AgentError extends Error implements ErreurAgent {
  override readonly name = "AgentError" as const;
  readonly code: string;
  readonly status: number;
  readonly data: RefusalExtras;

  constructor(code: string, message = "", status = 0, data: RefusalExtras | null = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.data = data ?? {};
  }

  /** Message of an AgentError: `code: message`. */
  override toString(): string {
    return this.message ? `${this.code}: ${this.message}` : this.code;
  }
}

/** Integers of `stat` the agent of this version writes as decimal text; an older agent wrote them as JSON numbers. */
const TEXT_INTEGERS: ReadonlySet<PropertyKey> = new Set(["size", "mtime_ns", "ino", "bytes"]);

/** The value at `at` in `v` (`undefined` past a value that is no object). */
const valueAt = (v: unknown, at: readonly PropertyKey[]): unknown =>
  at.reduce<unknown>((x, k) => (typeof x === "object" && x !== null ? Reflect.get(x, k) : undefined), v);

/** Whether `issues` refuse one of those integers because it came as a whole JSON number: the reply of an agent older than this host. */
function oldAgentForm(
  issues: readonly z.core.$ZodIssue[],
  raw: unknown,
  at: readonly PropertyKey[] = [],
): boolean {
  return issues.some((i) => {
    const where = [...at, ...i.path];
    if (i.code === "invalid_union") return i.errors.some((e) => oldAgentForm(e, raw, where));
    return (
      i.code === "invalid_type" &&
      TEXT_INTEGERS.has(where.at(-1) ?? "") &&
      Number.isInteger(valueAt(raw, where))
    );
  });
}

/** Decodes one frame of the agent: a frame that does not fit its schema is refused as `bad_response` with the text of its site, or as `agent_outdated` when it holds the integers of an older agent; only the path of the first problem is traced, never a value. */
export function parseFrame<T>(schema: z.ZodType<T>, raw: unknown, message: string): T {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  if (oldAgentForm(r.error.issues, raw)) {
    warnThrottled(
      `[files] sandbox agent out of date (${message})`,
      new Error(
        "its stat integers arrive as JSON numbers: the sandbox must restart to run the agent of this version",
      ),
    );
    throw new AgentError("agent_outdated", message);
  }
  warnThrottled(
    `[files] agent frame refused (${message})`,
    new Error(r.error.issues[0]?.path.join(".") ?? ""),
  );
  throw new AgentError("bad_response", message);
}

/** A line of a stream, read with the schema its marker calls for: `error` first, then `done`, else the item schema. */
function readLine<D, E>(
  obj: Dict,
  endSchema: z.ZodType<D>,
  itemSchema: z.ZodType<E>,
  message: string,
): ErrorFrame | D | E {
  if (Object.hasOwn(obj, "error")) return parseFrame(errorFrameSchema, obj, message);
  if (Object.hasOwn(obj, "done")) return parseFrame(endSchema, obj, message);
  return parseFrame(itemSchema, obj, message);
}

class Absent extends Error {}

class DeadlineExceeded extends Error {}

export interface AgentRead {
  readonly data: Buffer;
  readonly stat: ReadStat;
}

/** A line of grep results: a hit, or a file name alone (`filesOnly`). */
export type GrepFound = GrepHit | GrepFileHit;

export interface AgentListing {
  readonly entries: ListEntry[];
  readonly truncated: boolean;
  readonly errors: number;
}

/** Result of `git` through the agent (`returncode`, `stdout`, `stderr`, `truncated`, `timed_out`, `duration_ms`). */
export type ResultatGitAgent = z.infer<typeof gitResultSchema>;

/** End of a watch: the cursor (`last_seq`), the jobs still alive, whether the event counter was reset. A type alias, so it still fits the `Dict` its consumers declare. */
type WatchEnd = {
  readonly last_seq: number;
  readonly running: number;
  readonly reset: boolean;
};

let versionOverride: string | null = null;
let versionRead: { dir: string; version: string } | null = null;

/** `_VERSION_ATTENDUE`: fingerprint (16 hex) of `server.py`, read once; `""` when unreadable. */
export function expectedVersion(): string {
  if (versionOverride !== null) return versionOverride;
  const dir = agentDir();
  if (versionRead?.dir !== dir) {
    let version = "";
    try {
      version = createHash("sha256")
        .update(readFileSync(path.join(dir, "server.py")))
        .digest("hex")
        .slice(0, 16);
    } catch (e) {
      journalDe("sandbox").error(`[agent] ${dir}/server.py unreadable: ${String(e)}`);
    }
    versionRead = { dir, version };
  }
  return versionRead.version;
}

/** Tests: forced expected version; `null` goes back to the fingerprint of `server.py`. */
export function overrideExpectedVersion(v: string | null): void {
  versionOverride = v;
}

/** `_rel_sous`: a path returned by the agent is relative, normalized, under `base`. */
export function isUnder(p: unknown, base: string): boolean {
  if (typeof p !== "string" || !p || p.includes("\0") || p.startsWith("/")) return false;
  if (p.split("/").some((c) => c === "" || c === "." || c === "..")) return false;
  return !base || p.startsWith(trimEndChars(base, "/") + "/");
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });
/** Nesting no frame of the agent reaches (it writes a few levels); deeper, `JSON.stringify` could not write the value back. */
const FRAME_MAX_DEPTH = 1000;

/** `_objet`: a JSON object of UTF-8 bytes, nested at most `FRAME_MAX_DEPTH` levels, else `null`. */
export function jsonObject(raw: Uint8Array): Dict | null {
  try {
    const text = STRICT_UTF8.decode(raw);
    const d: unknown = JSON.parse(text);
    if (text.length > 2 * FRAME_MAX_DEPTH && nestedDeeperThan(d, FRAME_MAX_DEPTH))
      throw new RangeError("nesting too deep");
    return estDict(d) ? d : null;
  } catch (e) {
    warnNameOnly("[files] agent response is not a JSON object", e);
    return null;
  }
}

/** `_chemin`: a path handed to the agent is UTF-8 (the agent refuses the rest). */
function utf8Path(p: string): string {
  if (!p.isWellFormed()) throw new AgentError("bad_path", "path not in UTF-8");
  return p;
}

/** `_entier_borne`: integer within `[min, max]`. */
function checkBoundedInt(v: string | number, min: bigint, max: bigint): void {
  const b = BigInt(v);
  if (b < min || b > max) throw new AgentError("bad_response", "invalid entry value");
}

/** `_entree_valide`: `raw` entry of the agent, relative name under PATH_MAX, bounded size, date and mode. */
export function checkEntry(d: ArchiveEntry, maxBytes: number): ArchiveEntry {
  if (!isUnder(d.entry, "") || Buffer.byteLength(d.entry, "utf8") > 4096)
    throw new AgentError("bad_response", "invalid entry name");
  checkBoundedInt(d.size, 0n, BigInt(maxBytes || 2 ** 50));
  checkBoundedInt(d.mtime_ns, -(1n << 100n), 1n << 100n);
  checkBoundedInt(d.mode, 0n, 0o7777n);
  return d;
}

/** `_bilan`: end report of an archive, bounded detail of the skipped entries (1000 at most, paths and codes cut). */
export function archiveReport(d: ArchiveDone): ArchiveDone {
  return {
    done: true,
    skipped: d.skipped
      .slice(0, 1000)
      .map((o) => ({ path: safeSlice(o.path, 0, 4096), error: safeSlice(o.error, 0, 64) })),
    truncated: d.truncated,
    files: d.files,
    dirs: d.dirs,
    bytes: d.bytes,
    omitted: d.omitted,
  };
}

const offsetsByDay = new Map<number, [number | null, number][]>();

/** `tm_gmtoff` of local time at instant `t` (seconds). */
function offsetAt(t: number): number {
  return Math.round(-new Date(t * 1000).getTimezoneOffset() * 60);
}

/** Local time offsets between `start` and `end`: `[[bound, seconds], …]`, the last one unbounded, 256 at most. */
export function offsetsBetween(start: number, end: number): [number | null, number][] {
  let t = start;
  let cur = offsetAt(t);
  const result: [number | null, number][] = [];
  while (t < end) {
    const next = Math.min(t + 86400, end);
    if (offsetAt(next) !== cur) {
      let low = t;
      let high = next;
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (offsetAt(middle) === cur) low = middle;
        else high = middle;
      }
      result.push([Math.trunc(high), cur]);
      cur = offsetAt(next);
    }
    t = next;
  }
  result.push([null, cur]);
  return result.slice(-256);
}

/** `_decalages_hote`: from 1980 (start of zip dates) to two years from now, computed once a day. */
export function hostOffsets(): [number | null, number][] {
  const now = Date.now() / 1000;
  const day = Math.floor(now / 86400);
  const cached = offsetsByDay.get(day);
  if (cached !== undefined) return cached;
  const result = offsetsBetween(315532800, now + 2 * 365 * 86400);
  offsetsByDay.clear();
  offsetsByDay.set(day, result);
  return result;
}

/** `_lignes`: objects of an NDJSON stream, bounded lines and total, keep-alives (`{"tick"}`) ignored. */
export async function* ndjsonLines(
  chunks: AsyncIterable<Uint8Array>,
  max: number,
  lineMax = LINE_MAX,
): AsyncGenerator<Dict> {
  let buffer = Buffer.alloc(0);
  let total = 0;
  for await (const b of chunks) {
    total += b.length;
    if (total > max) throw new AgentError("too_large", `response over ${max} bytes`);
    const from = buffer.length;
    buffer = buffer.length ? Buffer.concat([buffer, b]) : Buffer.from(b);
    let start = 0;
    let i = buffer.indexOf(0x0a, from);
    while (i >= 0) {
      if (i - start > lineMax) throw new AgentError("bad_response", "NDJSON line too long");
      const line = buffer.subarray(start, i);
      start = i + 1;
      if (line.toString("latin1").trim()) {
        const obj = jsonObject(line);
        if (obj === null) throw new AgentError("bad_response", "invalid NDJSON line");
        if (!Object.hasOwn(obj, "tick")) yield obj;
      }
      i = buffer.indexOf(0x0a, start);
    }
    if (start) buffer = buffer.subarray(start);
    if (buffer.length > lineMax) throw new AgentError("bad_response", "NDJSON line too long");
  }
}

/** The first `n` received bytes, removed from the chunks: a view when one chunk holds them, else a single copy outside the shared Node pool (which it would retain). */
function takeBytes(chunks: Buffer[], n: number): Buffer {
  if (n === 0) return Buffer.alloc(0);
  const first = chunks[0];
  if (first !== undefined && first.length >= n) {
    if (first.length === n) chunks.shift();
    else chunks[0] = first.subarray(n);
    return first.subarray(0, n);
  }
  const out = Buffer.allocUnsafeSlow(n);
  let written = 0;
  while (written < n) {
    const b = chunks.shift();
    if (b === undefined) throw new AgentError("bad_response", "truncated frame");
    const k = Math.min(b.length, n - written);
    b.copy(out, written, 0, k);
    written += k;
    if (k < b.length) chunks.unshift(b.subarray(k));
  }
  return out;
}

/** `_trames`: `[kind, body]` frames of an archive: `D` (bytes, `max` in total) or `J` (JSON object), each bounded; received chunks are kept in a list, never re-concatenated on each arrival. */
export async function* archiveFrames(
  chunks: AsyncIterable<Uint8Array>,
  max: number,
): AsyncGenerator<[string, Buffer]> {
  const received: Buffer[] = [];
  let available = 0;
  let dataBytes = 0;
  let kind = "";
  let n = -1; // expected body length; -1: header to read
  for await (const b of chunks) {
    received.push(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
    available += b.byteLength;
    for (;;) {
      if (n < 0) {
        if (available < 5) break;
        const t = takeBytes(received, 5);
        available -= 5;
        kind = t.toString("latin1", 0, 1);
        n = t.readUInt32BE(1);
        if (n > (kind === "D" ? FRAME_D : kind === "J" ? FRAME_J : -1))
          throw new AgentError("bad_response", "invalid frame");
      }
      if (available < n) break;
      const body = takeBytes(received, n);
      available -= n;
      if (kind === "D") {
        dataBytes += n;
        if (dataBytes > max) throw new AgentError("too_large", `archive over ${max} bytes`);
      }
      n = -1;
      yield [kind, body];
    }
  }
  if (n >= 0 || available) throw new AgentError("bad_response", "truncated frame");
}

/** `AgentArchive`: `debut` (plan), then archive bytes or objects (`progress`, `entry` as `raw`); `fin` (report) once all is read. */
/** An archive as the agent client reads it: the plan and the end report are the frames the agent sent, read by their schemas (the sandbox port types only the counts it needs). */
class ArchiveStream implements ArchiveAgent {
  debut: ArchiveStart = { start: true, files: 0, dirs: 0, bytes: 0, truncated: false };
  fin: ArchiveDone | null = null;
  private readonly iterator: AsyncIterator<[string, Buffer]>;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly closer: () => Promise<void>;

  constructor(
    frames: AsyncIterable<[string, Buffer]>,
    maxEntries: number,
    maxBytes: number,
    closer: () => Promise<void>,
  ) {
    this.iterator = frames[Symbol.asyncIterator]();
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.closer = closer;
  }

  async open(): Promise<void> {
    const r = await this.iterator.next();
    const [kind, body] = r.done ? ["", Buffer.alloc(0)] : r.value;
    const d = kind === "J" ? jsonObject(body) : null;
    this.debut = parseFrame(archiveStartSchema, d, "start of archive expected");
  }

  fermer(): Promise<void> {
    return this.closer();
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<Buffer | ArchiveEntry | ArchiveNote> {
    let entries = 0;
    let jsonTotal = 0;
    let remaining: number | null = null;
    const maxJson = (this.maxEntries || 20000) * 1024 + (64 << 20);
    for (let r = await this.iterator.next(); !r.done; r = await this.iterator.next()) {
      const [kind, body] = r.value;
      if (kind === "D") {
        if (remaining !== null) {
          remaining -= body.length;
          if (remaining < 0) throw new AgentError("bad_response", "more bytes than the announced size");
        }
        yield body;
        continue;
      }
      jsonTotal += body.length;
      if (jsonTotal > maxJson) throw new AgentError("bad_response", "too many JSON frames");
      const raw = jsonObject(body);
      if (raw === null) throw new AgentError("bad_response", "invalid JSON frame");
      const d = readLine(raw, archiveDoneSchema, archiveItemSchema, "invalid JSON frame");
      if ("error" in d) throw new AgentError(safeSlice(d.error, 0, 64), safeSlice(d.message, 0, 500));
      if ("done" in d) {
        this.fin = archiveReport(d);
        return;
      }
      if ("entry" in d) {
        entries++;
        if (this.maxEntries && entries > this.maxEntries)
          throw new AgentError("bad_response", "more entries than asked");
        checkEntry(d, this.maxBytes);
        remaining = d.kind === "file" ? Number(d.size) : null;
      }
      yield d;
    }
    throw new AgentError("bad_response", "archive interrupted");
  }
}

interface Connection {
  readonly client: Client;
  close(): Promise<void>;
}

/** Socket taken without following a link (`O_PATH|O_NOFOLLOW`), checked (`S_ISSOCK`) and reached through /proc/self/fd/N. */
function connect(socket: string, idleTimeoutS: number): Connection {
  let fd: number;
  try {
    fd = grabSocket(socket);
  } catch {
    throw new Absent();
  }
  const client = new Client("http://agent", {
    socketPath: `/proc/self/fd/${fd}`,
    connect: { timeout: 5_000 },
    headersTimeout: idleTimeoutS * 1000,
    bodyTimeout: idleTimeoutS * 1000,
    keepAliveTimeout: 1_000,
  });
  let isOpen = true;
  return {
    client,
    async close() {
      if (!isOpen) return;
      isOpen = false;
      try {
        await client.destroy();
      } finally {
        closeSync(fd);
      }
    },
  };
}

/** Connection error (request not sent). */
function isConnectError(e: unknown): boolean {
  const x = e as { syscall?: unknown; code?: unknown } | null;
  return x?.syscall === "connect" || x?.code === "ECONNREFUSED" || x?.code === "ENOENT";
}

/** Name of a timeout (`ConnectTimeout`, `ReadTimeout`), `null` if it is not one. */
function timeoutName(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "UND_ERR_CONNECT_TIMEOUT") return "ConnectTimeout";
  if (code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") return "ReadTimeout";
  return null;
}

function transportName(e: unknown): string {
  if (isConnectError(e)) return "ConnectError";
  const code = (e as { code?: unknown } | null)?.code;
  if (code === "UND_ERR_SOCKET" || code === "ECONNRESET" || code === "EPIPE") return "ReadError";
  return "RemoteProtocolError";
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Drops a response body without raising an uncaught error. */
export function discardBody(body: { on(e: "error", f: () => void): unknown; destroy(): unknown }): void {
  body.on("error", () => undefined);
  body.destroy();
}

/** `_borne`: whole body, never more than `max` bytes. */
export async function readBounded(chunks: AsyncIterable<Uint8Array>, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const b of chunks) {
    n += b.length;
    if (n > max) throw new AgentError("too_large", `response over ${max} bytes`);
    parts.push(Buffer.from(b));
  }
  return Buffer.concat(parts);
}

/** Body ready to send: announced size (Content-Length) and a source that can be replayed once. */
interface PreparedBody {
  readonly size: number;
  body(): Buffer | Readable;
  cleanup(): Promise<void>;
}

async function* inChunks(
  source: AsyncIterable<Uint8Array>,
  size: number,
  report?: (n: number) => void,
): AsyncGenerator<Buffer> {
  let remaining = size;
  for await (const raw of source) {
    if (remaining <= 0) return;
    const b = Buffer.from(raw.subarray(0, remaining));
    remaining -= b.length;
    report?.(b.length);
    yield b;
  }
}

function isFileUpload(d: DonneesEnvoi): d is { readonly chemin: string; readonly debut?: number } {
  return typeof d === "object" && "chemin" in d && typeof d.chemin === "string";
}

function isStreamUpload(
  d: DonneesEnvoi,
): d is { readonly flux: AsyncIterable<Uint8Array>; readonly taille: number } {
  return typeof d === "object" && "flux" in d && "taille" in d;
}

/** `_corps_envoi`: bytes as they are, a file read by 1 MiB blocks from `debut`, a stream of known size, or a bare stream copied to a 0600 temporary file. */
async function prepareBody(d: DonneesEnvoi, report?: (n: number) => void): Promise<PreparedBody> {
  if (d instanceof Uint8Array) {
    const b = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
    report?.(b.length);
    return { size: b.length, body: () => b, cleanup: async () => undefined };
  }
  if (isFileUpload(d)) {
    const start = d.debut ?? 0;
    const size = Math.max(0, statSync(d.chemin).size - start);
    return {
      size,
      body: () =>
        size === 0
          ? Buffer.alloc(0)
          : Readable.from(
              inChunks(createReadStream(d.chemin, { start: start, highWaterMark: 1 << 20 }), size, report),
            ),
      cleanup: async () => undefined,
    };
  }
  if (isStreamUpload(d)) {
    const stream = Readable.from(inChunks(d.flux, d.taille, report));
    return { size: d.taille, body: () => stream, cleanup: async () => undefined };
  }
  const dir = await mkdtemp(path.join(tmpdir(), "elpis-envoi-"));
  const file = path.join(dir, "corps");
  try {
    const h = await open(file, "wx", 0o600);
    try {
      for await (const b of d) await h.write(b);
    } finally {
      await h.close();
    }
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
  const prepared = await prepareBody({ chemin: file }, report);
  return { ...prepared, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** The fields of a refusal body that fit their schema; one that does not is dropped and named in a warning, so the code of the refusal never gets lost. */
function parseRefusal(d: Dict): z.infer<typeof refusalSchema> {
  const r = refusalSchema.safeParse(d);
  if (r.success) return r.data;
  const bad = new Set(r.error.issues.map((i) => String(i.path[0])));
  journalDe("files").warn(`[files] agent refusal: fields dropped (${[...bad].join(", ")})`);
  return refusalSchema.parse(Object.fromEntries(Object.entries(d).filter(([k]) => !bad.has(k))));
}

/** `_refus`: a reply ≥ 400 turned into an `AgentError` (bounded code, message and data). */
async function throwRefusal(status: number, body: AsyncIterable<Uint8Array>): Promise<never> {
  let raw: Buffer = Buffer.alloc(0);
  try {
    raw = await readBounded(body, SMALL);
  } catch (e) {
    if (!(e instanceof AgentError)) throw e;
  }
  const d = jsonObject(raw);
  const { error, message, ...extras } = d === null ? {} : parseRefusal(d);
  throw new AgentError(
    safeSlice(error || `http_${status}`, 0, 64),
    safeSlice(message ?? "", 0, 500),
    status,
    extras,
  );
}

/** Asynchronous lock (one agent startup at a time). */
class Mutex {
  private queue: Promise<void> = Promise.resolve();

  async run<T>(f: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release = (): void => undefined;
    this.queue = new Promise<void>((ok) => {
      release = ok;
    });
    await previous;
    try {
      return await f();
    } finally {
      release();
    }
  }
}

interface StreamOptions {
  readonly passive?: boolean;
  readonly timeoutS?: number;
  readonly noActivity?: boolean;
  readonly idleTimeoutS?: number;
  readonly params?: Record<string, string | number>;
  readonly json?: unknown;
  readonly body?: PreparedBody;
}

/** Open reply: headers read, body to read within the total bound of the operation, `close()` in `finally`. */
interface OpenStream {
  readonly headers: Dispatcher.ResponseData["headers"];
  body(): AsyncGenerator<Buffer>;
  close(): Promise<void>;
}

function toBuffer(b: unknown): Buffer {
  return Buffer.isBuffer(b) ? b : Buffer.from(b as Uint8Array);
}

/** Reading of the body, its errors translated like those of the request. */
async function* translatedRead(
  body: AsyncIterable<unknown>,
  translate: (e: unknown) => AgentError,
): AsyncGenerator<Buffer> {
  try {
    for await (const b of body) yield toBuffer(b);
  } catch (e) {
    if (e instanceof AgentError) throw e;
    throw translate(e);
  }
}

/** Fails `promise` when `signal` aborts (only the wait is dropped, like an asyncio cancellation). */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DeadlineExceeded());
  return new Promise<T>((ok, ko) => {
    const onAbort = (): void => ko(new DeadlineExceeded());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        ok(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", onAbort);
        ko(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

function withQuery(route: string, params?: Record<string, string | number>): string {
  if (!params) return route;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) q.set(k, String(v));
  return `${route}?${q.toString()}`;
}

/** The agent of ONE sandbox; `sandbox`: `sandboxPath` (`P/work`), `status`, `ensureRunning`, `startAgent` (UserSandbox). */
export class AgentClient implements AgentBac {
  readonly socketPath: string;
  private versionOk = false;
  private relaunched = false;
  private failedUntil = 0;
  private failureCause = "";
  private readonly mutex = new Mutex();
  private readonly bac: BacPourAgent;

  constructor(bac: BacPourAgent) {
    this.bac = bac;
    this.socketPath = path.posix.join(path.posix.dirname(bac.sandboxPath), AGENT_RUN_DIR, "agent.sock");
  }

  get sandbox(): BacPourAgent {
    return this.bac;
  }

  /** Folder of the host's Git relay (`RELAY_DIR`, next to the accounts), mounted on `RELAY_MOUNT`. */
  get relayDir(): string {
    return path.posix.join(path.posix.dirname(path.posix.dirname(this.bac.sandboxPath)), RELAY_DIR);
  }

  /** Raw connection to a server of the container (its loopback included); a stopped sandbox is not started. */
  async tunnel(port: number): Promise<Duplex> {
    if (!this.versionOk) await this.checkVersion(true);
    let fd: number;
    try {
      fd = grabSocket(this.socketPath);
    } catch {
      throw new AgentError("agent_unavailable", "no agent to reach");
    }
    try {
      return await new Promise<Duplex>((resolve, reject) => {
        const req = httpRequest({
          socketPath: `/proc/self/fd/${fd}`,
          method: "CONNECT",
          path: `localhost:${port}`,
          agent: false,
        });
        // Whole duration, not silence: an agent that answers byte by byte is cut too.
        const late = setTimeout(() => req.destroy(new Error("no answer from the agent")), 10_000);
        req.once("close", () => clearTimeout(late));
        req.once("connect", (res, socket, head) => {
          clearTimeout(late);
          if (res.statusCode === 200) {
            if (head.length > 0) socket.unshift(head);
            return resolve(socket);
          }
          socket.destroy();
          reject(new AgentError(res.statusCode === 502 ? "no_server" : "busy", `port ${port}`));
        });
        req.once("error", (e) => reject(new AgentError("agent_unavailable", message(e))));
        req.end();
      });
    } finally {
      closeSync(fd);
    }
  }

  /** TCP servers listening in the container. */
  async ports(): Promise<z.infer<typeof portsReplySchema>["ports"]> {
    const d = await this.json("GET", "/v1/ports", SMALL, portsReplySchema, "invalid ports response", {
      passive: true,
    });
    return d.ports;
  }

  hello(): Promise<Hello> {
    return this.json("GET", "/v1/hello", SMALL, helloSchema, "invalid hello response");
  }

  async stat(
    paths: Iterable<string>,
    o: { hash?: boolean; hashMax?: number; passive?: boolean } = {},
  ): Promise<StatEntry[]> {
    const relPaths = [...paths];
    const max = SMALL + relPaths.reduce((n, c) => n + 6 * Array.from(c).length + 512, 0);
    const d = await this.json("POST", "/v1/stat", max, statReplySchema, "invalid stat response", {
      passive: o.passive ?? false,
      json: { paths: relPaths, hash: o.hash ?? false, hash_max: o.hashMax ?? 64 << 20 },
    });
    return d.entries;
  }

  /** `expect*`: the version read (size, mtime, inode) must be that one, else `changed`. */
  async read(
    p: string,
    o: {
      offset?: number;
      length?: number;
      maxBytes?: number;
      expectSize?: string;
      expectMtimeNs?: string;
      expectIno?: string;
    } = {},
  ): Promise<AgentRead> {
    const maxBytes = o.maxBytes ?? 64 << 20;
    const params: Record<string, string | number> = {
      path: utf8Path(p),
      offset: o.offset ?? 0,
      max: maxBytes,
    };
    for (const [key, val] of [
      ["length", o.length],
      ["expect_size", o.expectSize],
      ["expect_mtime_ns", o.expectMtimeNs],
      ["expect_ino", o.expectIno],
    ] as const)
      if (val !== undefined) params[key] = val;
    const stream = await this.open("GET", "/v1/read", { params });
    try {
      const data = await readBounded(stream.body(), maxBytes);
      const raw = stream.headers["x-elpis-stat"];
      const stat = parseFrame(
        readStatSchema,
        typeof raw === "string" ? jsonObject(Buffer.from(raw, "latin1")) : null,
        "invalid read state",
      );
      return { data, stat };
    } finally {
      await stream.close();
    }
  }

  /** `kinds`, `nameGlob`, `nameContains`: only those entries are returned (and counted); everything is walked. */
  async list(
    p = "",
    o: {
      depth?: number;
      maxEntries?: number;
      hidden?: boolean;
      prune?: Iterable<string>;
      exclude?: Iterable<string>;
      deadlineS?: number;
      nameContains?: string;
      kinds?: Iterable<string>;
      nameGlob?: string;
      passive?: boolean;
    } = {},
  ): Promise<AgentListing> {
    const maxEntries = o.maxEntries ?? 20000;
    const entries: ListEntry[] = [];
    const stream = await this.open("POST", "/v1/list", {
      passive: o.passive ?? false,
      json: {
        path: p,
        depth: o.depth ?? 1,
        max_entries: maxEntries,
        hidden: o.hidden ?? true,
        prune: [...(o.prune ?? [])],
        exclude: [...(o.exclude ?? [])],
        deadline_s: o.deadlineS ?? 30.0,
        name_contains: o.nameContains ?? "",
        kinds: [...(o.kinds ?? [])],
        name_glob: o.nameGlob ?? "",
      },
    });
    try {
      for await (const obj of ndjsonLines(stream.body(), (1 << 20) + maxEntries * 1024)) {
        const f = readLine(obj, listDoneSchema, listEntrySchema, "invalid list line");
        if ("error" in f) throw new AgentError(f.error, f.message);
        if ("done" in f) return { entries, truncated: f.truncated, errors: f.errors };
        if (entries.length >= maxEntries) throw new AgentError("bad_response", "more entries than asked");
        if (!isUnder(f.path, p)) throw new AgentError("bad_response", "path outside the asked list");
        entries.push(f);
      }
    } finally {
      await stream.close();
    }
    throw new AgentError("bad_response", "list interrupted");
  }

  /** Folders of the editor's tree, one level each: `known` ones (path → mtime_ns) only when changed, `paths` ones when not known, then their subfolders breadth first while `budget` entries remain. */
  async tree(
    paths: readonly string[],
    o: { known?: Readonly<Record<string, string>>; hidden?: boolean; budget?: number; maxDir?: number } = {},
  ): Promise<TreeFolder[]> {
    const stream = await this.open("POST", "/v1/tree", {
      json: {
        paths: paths.map(utf8Path),
        known: o.known ?? {},
        hidden: o.hidden ?? false,
        budget: o.budget ?? 0,
        max_dir: o.maxDir ?? 20_000,
        deadline_s: 10,
      },
    });
    const folders: TreeFolder[] = [];
    try {
      for await (const obj of ndjsonLines(stream.body(), 64 << 20, 16 << 20)) {
        const f = readLine(obj, treeDoneSchema, treeFolderSchema, "invalid tree line");
        if ("error" in f) throw new AgentError(f.error, f.message);
        if ("done" in f) return folders;
        const p = "dir" in f ? f.dir : f.gone;
        if (p !== "" && !isUnder(p, "")) throw new AgentError("bad_response", "folder outside /work");
        folders.push(f);
      }
    } finally {
      await stream.close();
    }
    throw new AgentError("bad_response", "tree interrupted");
  }

  /** (matched lines, report) in the files `paths`; `filesOnly`: one `{"file"}` per matching file. */
  async grep(
    paths: Iterable<string>,
    needle: string,
    o: {
      ignoreCase?: boolean;
      maxFileBytes?: number;
      maxHits?: number;
      filesOnly?: boolean;
      width?: number;
      deadlineS?: number;
      regex?: boolean;
      context?: number;
      maxLine?: number;
    } = {},
  ): Promise<[GrepFound[], GrepSummary]> {
    const relPaths = [...paths];
    const requested = new Set(relPaths);
    const maxHits = o.maxHits ?? 2000;
    const width = o.width ?? 260;
    const context = o.context ?? 0;
    const maxLine = o.maxLine ?? 20000;
    const found: GrepFound[] = [];
    const stream = await this.open("POST", "/v1/grep", {
      json: {
        paths: relPaths,
        needle,
        ignore_case: o.ignoreCase ?? true,
        max_file_bytes: o.maxFileBytes ?? 20 << 20,
        max_hits: maxHits,
        files_only: o.filesOnly ?? false,
        width,
        deadline_s: o.deadlineS ?? 600.0,
        regex: o.regex ?? false,
        context,
        max_line: maxLine,
      },
    });
    const line = (context ? Math.max(width, maxLine + 2 * context) : width) * 6 + 1024;
    try {
      for await (const obj of ndjsonLines(
        stream.body(),
        (1 << 20) + maxHits * line,
        Math.max(LINE_MAX, line),
      )) {
        const f = readLine(
          obj,
          grepDoneSchema,
          o.filesOnly ? grepFilesItemSchema : grepItemSchema,
          "invalid search line",
        );
        if ("error" in f) throw new AgentError(f.error, f.message);
        if ("done" in f) return [found, f];
        if ("started" in f) continue;
        if (found.length >= maxHits) throw new AgentError("bad_response", "more lines than asked");
        if (!requested.has(f.file)) throw new AgentError("bad_response", "file not asked for");
        found.push(f);
      }
    } finally {
      await stream.close();
    }
    throw new AgentError("bad_response", "search interrupted");
  }

  /** {path: bytes, or `null`: absent, special, too large} of the first files, in one call; the agent stops before `maxTotal`. */
  async readMany(
    paths: Iterable<string>,
    o: { maxFile?: number; maxTotal?: number; passive?: boolean } = {},
  ): Promise<Map<string, Buffer | null>> {
    const relPaths = [...paths].map(utf8Path);
    const requested = new Set(relPaths);
    const maxFile = o.maxFile ?? 1 << 20;
    const maxTotal = o.maxTotal ?? 32 << 20;
    const result = new Map<string, Buffer | null>();
    const max = (1 << 20) + relPaths.length * 1024 + Math.floor((maxTotal * 4) / 3);
    const stream = await this.open("POST", "/v1/readmany", {
      passive: o.passive ?? false,
      json: { paths: relPaths, max_file: maxFile, max_total: maxTotal },
    });
    try {
      for await (const obj of ndjsonLines(stream.body(), max, LINE_MAX + Math.floor((maxFile * 4) / 3))) {
        const f = readLine(obj, readManyDoneSchema, readManyItemSchema, "invalid read line");
        if ("error" in f) throw new AgentError(f.error, f.message);
        if ("done" in f) return result;
        if ("started" in f) continue;
        if (!requested.has(f.path) || result.has(f.path))
          throw new AgentError("bad_response", "file not asked for");
        if (!("b64" in f)) {
          result.set(f.path, null);
          continue;
        }
        const data = base64Strict(f.b64);
        if (data === null) throw new AgentError("bad_response", "invalid base64");
        if (data.length > maxFile) throw new AgentError("bad_response", "file larger than asked");
        result.set(f.path, data);
      }
    } finally {
      await stream.close();
    }
    throw new AgentError("bad_response", "read interrupted");
  }

  /** Atomic write; preconditions checked by the agent at replacement: `changed` / `exists` (412). */
  async write(
    p: string,
    data: DonneesEnvoi,
    o: {
      mode?: string;
      parents?: boolean;
      ifAbsent?: boolean;
      ifSha256?: string;
      ifMtimeNs?: string;
    } = {},
  ): Promise<WriteResult> {
    const body = await prepareBody(data);
    try {
      const params: Record<string, string | number> = { path: utf8Path(p), max: body.size };
      if (o.mode !== undefined) params["mode"] = o.mode;
      if (o.parents) params["parents"] = 1;
      if (o.ifAbsent) params["if_absent"] = 1;
      if (o.ifSha256) params["if_sha256"] = o.ifSha256;
      if (o.ifMtimeNs !== undefined) params["if_mtime_ns"] = o.ifMtimeNs;
      return await this.json("PUT", "/v1/write", SMALL, writeResultSchema, "invalid write response", {
        params,
        body,
      });
    } finally {
      await body.cleanup();
    }
  }

  /** Snapshot before a command: `{"id", "complete", "files"}`; `allKinds`: links and special files too. */
  changesBegin(
    skip: Iterable<string>,
    o: { maxEntries?: number; deadlineS?: number; allKinds?: boolean } = {},
  ): Promise<ChangesBegin> {
    return this.json("POST", "/v1/changes/begin", SMALL, changesBeginSchema, "invalid snapshot response", {
      json: {
        skip: [...skip],
        max_entries: o.maxEntries ?? 20000,
        deadline_s: o.deadlineS ?? 1.5,
        ...(o.allKinds ? { all_kinds: true } : {}),
      },
    });
  }

  /** (files changed since `changesBegin`, `total` / `complete` report); contents `{"b64"}`, else `{"state"}`. */
  async changesEnd(
    ident: string,
    o: { maxFiles?: number; maxBytes?: number; maxFile?: number } = {},
  ): Promise<[ChangedFile[], ChangesSummary]> {
    const maxFiles = o.maxFiles ?? 200;
    const maxBytes = o.maxBytes ?? 32 << 20;
    const maxFile = o.maxFile ?? 5 << 20;
    const seen: ChangedFile[] = [];
    const max = (1 << 20) + maxFiles * 2048 + Math.floor((maxBytes * 4) / 3);
    const line = LINE_MAX + 2 * (Math.floor((maxFile * 4) / 3) + 4);
    const stream = await this.open("POST", "/v1/changes/end", {
      json: { id: ident, max_files: maxFiles, max_bytes: maxBytes, max_file: maxFile },
    });
    try {
      for await (const obj of ndjsonLines(stream.body(), max, line)) {
        const f = readLine(obj, changesDoneSchema, changedFileSchema, "invalid snapshot line");
        if ("error" in f) throw new AgentError(f.error, f.message);
        if ("done" in f) return [seen, f];
        if (seen.length >= maxFiles) throw new AgentError("bad_response", "more files than asked");
        if (!isUnder(f.path, "")) throw new AgentError("bad_response", "invalid snapshot path");
        seen.push(f);
      }
    } finally {
      await stream.close();
    }
    throw new AgentError("bad_response", "snapshot interrupted");
  }

  /** Appends `data` to the file (`truncate`: creates or empties it first); never replayed once sent. */
  async append(
    p: string,
    data: DonneesEnvoi,
    o: { parents?: boolean; truncate?: boolean } = {},
  ): Promise<AppendResult> {
    const body = await prepareBody(data);
    try {
      const params: Record<string, string | number> = { path: utf8Path(p), max: body.size };
      if (o.parents) params["parents"] = 1;
      if (o.truncate) params["truncate"] = 1;
      return await this.json("PUT", "/v1/append", SMALL, appendResultSchema, "invalid append response", {
        params,
        body,
      });
    } finally {
      await body.cleanup();
    }
  }

  /** `mkdir`, `remove`, `rename`, `copy`, `chmod`, `du`; removal and copy are awaited up to the bound of an operation. */
  fsop(op: string, args: Dict = {}): Promise<FsopResult> {
    return this.json("POST", "/v1/fsop", SMALL, fsopResultSchema, "invalid operation response", {
      json: { op, ...args },
      ...this.fsopWait(op, args),
    });
  }

  /** `fsop clear`: empties /work, returns the removed entries and those that resisted. */
  clear(): Promise<ClearResult> {
    return this.json("POST", "/v1/fsop", SMALL, clearResultSchema, "invalid emptying response", {
      json: { op: "clear" },
      idleTimeoutS: agentSettings.totalTimeoutS,
    });
  }

  private fsopWait(op: string, args: Dict): { idleTimeoutS?: number } {
    if (op === "remove" || op === "copy") return { idleTimeoutS: agentSettings.totalTimeoutS };
    if (op !== "du") return {};
    const d = args["deadline_s"];
    return { idleTimeoutS: (typeof d === "number" && d !== 0 ? d : 10) + 10 };
  }

  /** `git <args>` in `cwd` (relative to /work), under the container UID; `relay`: network through the host's Git relay. */
  async git(
    cwd: string,
    args: Iterable<string>,
    o: {
      timeoutS?: number;
      maxOut?: number;
      env?: Record<string, string>;
      relay?: Record<string, string>;
      passive?: boolean;
    } = {},
  ): Promise<ResultatGitAgent> {
    const timeoutS = o.timeoutS ?? 60;
    const maxOut = o.maxOut ?? 1 << 20;
    const body: Dict = { cwd: utf8Path(cwd), args: [...args], timeout_s: timeoutS, max_out: maxOut };
    if (o.env && Object.keys(o.env).length) body["env"] = o.env;
    if (o.relay && Object.keys(o.relay).length) body["relay"] = o.relay;
    const d = await this.json(
      "POST",
      "/v1/git",
      12 * maxOut + SMALL,
      gitResultSchema,
      "malformed git result",
      {
        json: body,
        passive: o.passive ?? false,
        idleTimeoutS: timeoutS + 30,
      },
    );
    return { ...d, stdout: safeSlice(d.stdout, 0, maxOut), stderr: safeSlice(d.stderr, 0, maxOut) };
  }

  /** `zip`, `tgz` or `raw` archive of `paths`, produced by the agent; call `fermer()` in `finally`. A zip carries the local time of the host. */
  async archive(paths: readonly string[] = [""], o: OptionsArchive): Promise<ArchiveStream> {
    const relPaths = paths.map(utf8Path);
    const format = o.format ?? "zip";
    const max = o.maxBytes + Math.floor(o.maxBytes / 64) + o.maxFiles * 10240 + (1 << 20);
    const deadlineS = o.deadlineS ?? 30.0;
    const body: Dict = {
      paths: relPaths,
      base: o.base ?? "",
      prefix: o.prefix ?? "",
      format,
      dirs: o.dirs ?? false,
      walk: o.walk ?? true,
      strict: o.strict ?? true,
      max_bytes: o.maxBytes,
      max_files: o.maxFiles,
      deadline_s: deadlineS,
    };
    if (format === "zip") body["utc_offsets"] = hostOffsets();
    const stream = await this.open("POST", "/v1/archive", {
      timeoutS: agentSettings.streamTimeoutS,
      idleTimeoutS: Math.max(agentSettings.idleTimeoutS, deadlineS + 30),
      noActivity: !(o.activity ?? true),
      json: body,
    });
    try {
      const a = new ArchiveStream(archiveFrames(stream.body(), max), o.maxFiles, o.maxBytes, () =>
        stream.close(),
      );
      await a.open();
      return a;
    } catch (e) {
      await stream.close();
      throw e;
    }
  }

  /** Replaces the content of folder `path` with the tar archive (gzip or not): bounds checked by the agent before the content is touched. */
  async extract(p: string, data: DonneesEnvoi, o: OptionsExtraction): Promise<ExtractResult> {
    const body = await prepareBody(data, o.onSent);
    try {
      const params: Record<string, string | number> = {
        path: utf8Path(p),
        max: body.size,
        max_bytes: o.maxBytes,
        max_file: o.maxFile,
        max_members: o.maxMembers,
      };
      if (o.keep) params["keep"] = o.keep;
      if (o.leave) params["leave"] = o.leave;
      return await this.json(
        "PUT",
        "/v1/extract",
        SMALL,
        extractResultSchema,
        "invalid extraction response",
        {
          params,
          body,
          timeoutS: agentSettings.archiveTimeoutS,
          idleTimeoutS: agentSettings.archiveTimeoutS,
        },
      );
    } finally {
      await body.cleanup();
    }
  }

  // ── background jobs (shell_job) ───────────────────────────────────────

  /** `POST /v1/jobs/start`: background job of the agent (`bash -c` in a new session, log `.bg/job-<id>.log`); `chainDepth` is written in each of its events. */
  jobsStart(o: {
    id: string;
    command: string;
    cwd?: string;
    env?: Readonly<Record<string, string>>;
    label?: string;
    wakeOn?: readonly string[];
    chainDepth?: number;
  }): Promise<JobStarted> {
    return this.json("POST", "/v1/jobs/start", SMALL, jobStartedSchema, "invalid launch response", {
      json: {
        id: o.id,
        command: o.command,
        cwd: utf8Path(o.cwd ?? ""),
        env: { ...(o.env ?? {}) },
        label: o.label ?? "",
        wake_on: [...(o.wakeOn ?? [])],
        ...(o.chainDepth !== undefined ? { chain_depth: o.chainDepth } : {}),
      },
    });
  }

  /** `POST /v1/jobs/kill`: marked group and processes stopped (KILL after the grace), purged if asked; awaited past the grace. */
  jobsKill(o: {
    id: string;
    signal?: "TERM" | "KILL" | "INT";
    graceS?: number;
    by?: "agent" | "user" | "core";
    purge?: boolean;
    passive?: boolean;
  }): Promise<JobKilled> {
    const grace = o.graceS ?? 5;
    return this.json("POST", "/v1/jobs/kill", SMALL, jobKilledSchema, "invalid stop response", {
      passive: o.passive ?? false,
      idleTimeoutS: grace + 30,
      json: {
        id: o.id,
        signal: o.signal ?? "TERM",
        grace_s: grace,
        by: o.by ?? "agent",
        purge: o.purge ?? false,
      },
    });
  }

  /** `GET /v1/jobs/status`: one job (`id`), or all those the agent tracks. */
  async jobsStatus(id = "", o: { passive?: boolean } = {}): Promise<JobCard[]> {
    const d = await this.json("GET", "/v1/jobs/status", 1 << 20, jobsReplySchema, "list of jobs expected", {
      passive: o.passive ?? false,
      ...(id ? { params: { id } } : {}),
    });
    return readCards(d.jobs);
  }

  /** `GET /v1/jobs/list`: tracked jobs and the `.bg/` cards unknown to the agent. */
  async jobsList(o: { passive?: boolean } = {}): Promise<JobCard[]> {
    const d = await this.json("GET", "/v1/jobs/list", 4 << 20, jobsReplySchema, "list of jobs expected", {
      passive: o.passive ?? false,
    });
    return readCards(d.jobs);
  }

  /** `POST /v1/jobs/watch` (always passive): events with seq > `sinceSeq` and report `{last_seq, running, reset}`; keep-alives ignored; `stop` cuts the wait. */
  async jobsWatch(
    sinceSeq: number,
    o: { waitS?: number; stop?: AbortSignal } = {},
  ): Promise<{ events: JobEvent[]; done: WatchEnd }> {
    const wait = Math.max(0, Math.min(o.waitS ?? 25, 25));
    if (o.stop?.aborted) throw new AgentError("cancelled", "watch stopped");
    const stream = await this.open("POST", "/v1/jobs/watch", {
      passive: true,
      timeoutS: wait + 30,
      idleTimeoutS: 30,
      json: { since_seq: sinceSeq, wait_s: wait },
    });
    const cut = (): void => void stream.close();
    o.stop?.addEventListener("abort", cut, { once: true });
    const events: JobEvent[] = [];
    const filesLog = journalDe("files");
    let seen = 0;
    try {
      if (o.stop?.aborted) throw new AgentError("cancelled", "watch stopped");
      for await (const obj of ndjsonLines(stream.body(), (1 << 20) + JOBS_BATCH * 8192)) {
        if (Object.hasOwn(obj, "error")) {
          const f = parseFrame(errorFrameSchema, obj, "invalid watch line");
          throw new AgentError(f.error, f.message);
        }
        if (Object.hasOwn(obj, "done")) {
          const f = parseFrame(watchDoneSchema, obj, "invalid watch line");
          return { events, done: { last_seq: f.last_seq, running: f.running, reset: f.reset } };
        }
        if (++seen > JOBS_BATCH) throw new AgentError("bad_response", "more events than allowed");
        // The events are read back from a file of the sandbox: one that does not parse is skipped, the cursor moves on with the end frame.
        const e = readOne(jobEventSchema, obj, "[files] agent job event skipped", filesLog);
        if (e !== null) events.push(e);
      }
    } catch (e) {
      if (o.stop?.aborted) throw new AgentError("cancelled", "watch stopped");
      throw e;
    } finally {
      o.stop?.removeEventListener("abort", cut);
      await stream.close();
    }
    throw new AgentError("bad_response", "watch interrupted");
  }

  // ── transport ──────────────────────────────────────────────────────────

  private async json<T>(
    method: string,
    route: string,
    max: number,
    schema: z.ZodType<T>,
    message: string,
    o: StreamOptions = {},
  ): Promise<T> {
    const stream = await this.open(method, route, o);
    let raw: Buffer;
    try {
      raw = await readBounded(stream.body(), max);
    } finally {
      await stream.close();
    }
    const d = jsonObject(raw);
    if (d === null) throw new AgentError("bad_response", "JSON object expected");
    return parseFrame(schema, d, message);
  }

  /** `_flux`: reply (≥ 400: `AgentError`) of an agent started if needed and of the right version; a CONNECTION failure is retried after a startup, nothing else. */
  private async open(method: string, route: string, o: StreamOptions): Promise<OpenStream> {
    const passive = o.passive ?? false;
    const limitS = o.timeoutS || agentSettings.totalTimeoutS;
    // Active request: the container is first brought up to the settings (recreated if they changed; fast otherwise).
    if (!passive)
      try {
        await this.bac.ensureRunning();
      } catch (e) {
        throw new AgentError("container_down", safeSlice(message(e), 0, 300));
      }
    if (!this.versionOk && route !== "/v1/hello") await this.checkVersion(passive);
    const headers: Record<string, string> = { ...HEADERS };
    if (passive || o.noActivity) Object.assign(headers, PASSIVE);
    let jsonBody: Buffer | null = null;
    if (o.json !== undefined) {
      jsonBody = Buffer.from(JSON.stringify(o.json), "utf-8");
      headers["content-type"] = "application/json";
    }
    if (o.body) headers["content-length"] = String(o.body.size);
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(new DeadlineExceeded()), limitS * 1000);
    timer.unref();
    const timedOut = (): AgentError => {
      this.versionOk = false;
      return new AgentError("timeout", `operation over ${fixedText(limitS, 0)} s`);
    };
    const translate = (e: unknown, result: boolean): AgentError | "connexion" => {
      if (stop.signal.aborted || e instanceof DeadlineExceeded) return timedOut();
      const name = timeoutName(e);
      if (name !== null) {
        this.versionOk = false;
        return new AgentError("timeout", `silent agent: ${name}`);
      }
      if (isConnectError(e) && !result) return "connexion";
      return new AgentError("transport", `${transportName(e)}: ${message(e)}`);
    };
    try {
      for (const attempt of [1, 2]) {
        let cx: Connection;
        try {
          cx = connect(this.socketPath, o.idleTimeoutS ?? agentSettings.idleTimeoutS);
        } catch {
          if (attempt === 2) throw new AgentError("agent_unavailable", "no agent to reach");
          await raceAbort(this.startAgentProcess(passive), stop.signal);
          continue;
        }
        let r: Dispatcher.ResponseData;
        try {
          r = await cx.client.request({
            path: withQuery(route, o.params),
            method: method as Dispatcher.HttpMethod,
            headers: headers,
            body: jsonBody ?? o.body?.body() ?? null,
            signal: stop.signal,
          });
        } catch (e) {
          await cx.close();
          const t = translate(e, false);
          if (t !== "connexion") throw t;
          if (attempt === 2) throw new AgentError("transport", `ConnectError: ${message(e)}`);
          await raceAbort(this.startAgentProcess(passive), stop.signal);
          continue;
        }
        if (r.statusCode >= 400) {
          try {
            await throwRefusal(
              r.statusCode,
              translatedRead(r.body, (e) => translate(e, true) as AgentError),
            );
          } finally {
            await cx.close();
          }
        }
        const close = async (): Promise<void> => {
          clearTimeout(timer);
          discardBody(r.body);
          await cx.close();
        };
        // Deadline reached without a close() from the caller: connection and descriptor are still released.
        stop.signal.addEventListener("abort", () => void cx.close(), { once: true });
        return {
          headers: r.headers,
          body: () =>
            translatedRead(r.body, (e) => {
              const t = translate(e, true);
              return t === "connexion" ? new AgentError("transport", `ConnectError: ${message(e)}`) : t;
            }),
          close,
        };
      }
      throw new AgentError("agent_unavailable", "no agent to reach");
    } catch (e) {
      clearTimeout(timer);
      if (e instanceof DeadlineExceeded) throw timedOut();
      throw e;
    }
  }

  /** `_sonder`: (`hello`, stuck) without startup; `[null, false]` when nobody listens, `[null, true]` when a process listens without answering. */
  private async probe(): Promise<[Hello | null, boolean]> {
    let cx: Connection;
    try {
      cx = connect(this.socketPath, agentSettings.probeS);
    } catch (e) {
      if (!(e instanceof Absent)) throw e;
      return [null, false];
    }
    const signal = AbortSignal.timeout(agentSettings.probeS * 1000);
    try {
      const r = await cx.client.request({
        path: "/v1/hello",
        method: "GET",
        headers: { ...HEADERS, ...PASSIVE },
        signal,
      });
      if (r.statusCode !== 200) {
        discardBody(r.body);
        return [null, false];
      }
      return [readHello(jsonObject(await readBounded(r.body, SMALL))), false];
    } catch (e) {
      if (isConnectError(e) && !signal.aborted) return [null, false];
      return [null, true];
    } finally {
      await cx.close();
    }
  }

  /** `_demarrer`: agent launched, container started if needed (unless `passive`); a failed startup is remembered. */
  private startAgentProcess(passive = false): Promise<Hello> {
    return this.mutex.run(async () => {
      const [d, stuck] = await this.probe();
      if (d !== null) return d;
      if (performance.now() / 1000 < this.failedUntil)
        throw new AgentError("agent_unavailable", this.failureCause || "start failed a short while ago");
      let st: EtatBac;
      try {
        st = await (passive ? this.bac.status() : this.bac.ensureRunning());
      } catch (e) {
        throw new AgentError("container_down", safeSlice(message(e), 0, 300));
      }
      if (!st.running) throw new AgentError("container_down", "the sandbox container is not running");
      try {
        await this.bac.startAgent(stuck);
      } catch (e) {
        this.failedUntil = performance.now() / 1000 + agentSettings.failureMemoryS;
        this.failureCause = safeSlice(message(e), 0, 400) || "agent not started";
        throw new AgentError("agent_unavailable", this.failureCause);
      }
      const deadline = performance.now() / 1000 + agentSettings.startupS;
      for (;;) {
        const [prepared] = await this.probe();
        if (prepared !== null) return prepared;
        if (performance.now() / 1000 > deadline) {
          this.failedUntil = performance.now() / 1000 + agentSettings.failureMemoryS;
          this.failureCause =
            "the agent did not start in time (sandbox image without the agent or without python3?)";
          throw new AgentError("agent_unavailable", this.failureCause);
        }
        await dormir(50);
      }
    });
  }

  /** `_verifier_version`: an agent of another version is stopped then relaunched, once per client. */
  private async checkVersion(passive = false): Promise<void> {
    let d = (await this.probe())[0] ?? (await this.startAgentProcess(passive));
    const expected = expectedVersion();
    await this.mutex.run(async () => {
      if (this.versionOk) return;
      const version = d.version;
      if (version !== expected && !this.relaunched) {
        this.relaunched = true;
        journalDe("sandbox").info(
          `[agent] ${this.socketPath}: version ${safeSlice(version ?? "unknown", 0, 32)}, expected ${expected} → restart`,
        );
        await this.shutdownAgent(version);
        const deadline = performance.now() / 1000 + agentSettings.relaunchS;
        while (performance.now() / 1000 < deadline) {
          if ((await this.probe())[0] === null) break;
          await dormir(50);
        }
      }
    });
    if (!this.versionOk) {
      d = (await this.probe())[0] ?? (await this.startAgentProcess(passive));
      const version = d.version;
      if (version !== expected)
        journalDe("sandbox").warn(
          `[agent] ${this.socketPath}: outdated sandbox agent (version ` +
            `${safeSlice(version ?? "unknown", 0, 32)}, expected ${expected}), still there after its ` +
            "restart: the sandbox must be restarted to run this version's agent, its answers may be refused " +
            "until then (code updated without restarting the application?)",
        );
      this.versionOk = true;
    }
  }

  /** `POST /v1/shutdown` (refused if another process already replaced it); any failure ignored. */
  private async shutdownAgent(version: string | null): Promise<void> {
    let cx: Connection;
    try {
      cx = connect(this.socketPath, agentSettings.probeS);
    } catch (e) {
      if (!(e instanceof Absent)) throw e;
      return;
    }
    try {
      const r = await cx.client.request({
        path: "/v1/shutdown",
        method: "POST",
        headers: { ...HEADERS, "content-type": "application/json" },
        body: JSON.stringify({ if_version: version }),
        signal: AbortSignal.timeout(agentSettings.probeS * 1000),
      });
      discardBody(r.body);
    } catch (e) {
      journalDe("files").debug(
        `[files] agent shutdown request failed: ${e instanceof Error ? e.name : "error"}`,
      );
    } finally {
      await cx.close();
    }
  }
}

/** Most events in one reply of `/v1/jobs/watch` (`_JOBS_VEILLE_LOT` of the agent). */
export const JOBS_BATCH = 256;

/** Hello of an agent of any version: a version handshake must read the hello of an older agent, whose shape may differ; `version: null` is an unknown version, hence a relaunch. */
type Hello = { readonly version: string | null };

/** The job cards that parse: they come back from files the sandbox can rewrite, so one bad card must not fail the list. */
function readCards(items: readonly unknown[]): JobCard[] {
  return readEach(jobCardSchema, items, "[files] agent job card skipped", journalDe("files"));
}

function readHello(d: Dict | null): Hello | null {
  if (d === null) return null;
  const r = helloSchema.safeParse(d);
  if (r.success) return r.data;
  journalDe("files").debug("[files] agent hello without a readable version: relaunch");
  return { version: null };
}
