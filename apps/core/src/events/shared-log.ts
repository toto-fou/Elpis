// SPDX-License-Identifier: MIT
/** apps/core/src/events/shared-log.ts — writes the JSONL log shared by every process (`access_logging.write_event`): kept O_APPEND descriptor, 8 MB rotation, recovery after another process rotates. */
import {
  closeSync,
  existsSync,
  fchmodSync,
  fstatSync,
  mkdirSync,
  openSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { inspect } from "node:util";

import {
  bestEffort,
  isErrno,
  modePartage,
  safeSlice,
  stringifyExactInts,
  warnThrottled,
} from "@elpis/common";
import { envInt, inUserDb } from "@elpis/config";

import type { EcrireJournal, LigneJournal } from "./systeme";

/** Integer of an environment variable within [min, max], else the fallback. */
function envInteger(name: string, fallback: number, min: number, max: number): number {
  const n = envInt(process.env, name);
  if (n === undefined) return fallback;
  if (n >= min && n <= max) return n;
  warnThrottled(`[events] env ${name}`, new Error(`outside ${min}..${max}, the default ${fallback} applies`));
  return fallback;
}

/** File size before rotation (ELPIS_APP_LOG_MAX_MO, 8 MB by default) and old files kept (ELPIS_APP_LOG_ROTATIONS, 3). */
export const LOG_MAX_BYTES = envInteger("ELPIS_APP_LOG_MAX_MO", 8, 1, 1024) * 1024 * 1024;
export const KEPT_ROTATIONS = envInteger("ELPIS_APP_LOG_ROTATIONS", 3, 1, 50);
/** Amortised size check: one `stat` every 256 lines written by this process. */
const CHECK_EVERY_LINES = 256;
/** Inode revalidated at most 2 s apart (`_REVAL_EVERY_S`). */
const REVALIDATE_MS = 2_000;

/** Segment that opens a preview (`/api/sandbox/pv/<token>`, `/webview/<id>`): a secret, never written to the log the staff reads. */
const PREVIEW_TOKEN = /(\/(?:api\/sandbox\/pv|webview)\/)[^/\s"'?#\\]+/gu;

export function maskPreviewTokens(input: string): string {
  return input.replace(PREVIEW_TOKEN, "$1<token>");
}

/** `app.log.jsonl` in `ELPIS_APP_LOG_DIR` (installation: /var/log/elpis, which rsyslog reads), else in `<data>/user_db/logs`. */
export function sharedLogPath(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env["ELPIS_APP_LOG_DIR"] || inUserDb("logs");
  return path.join(dir, "app.log.jsonl");
}

/** `_rotate_if_needed`: `.3` removed, `.2` → `.3`, `.1` → `.2`, the log → `.1`; true when the log was rotated. */
export function rotateIfFull(file: string, maxBytes = LOG_MAX_BYTES): boolean {
  const size = bestEffort(
    "[events] stat log file",
    () => statSync(file).size,
    (e) => isErrno(e, "ENOENT"),
  );
  if (size === undefined || size < maxBytes) return false;
  const rotated = bestEffort("[events] rotate log file", () => {
    for (let i = KEPT_ROTATIONS; i > 0; i--) {
      const source = `${file}.${i}`;
      if (i === KEPT_ROTATIONS) {
        if (existsSync(source)) removeBestEffort(source);
        continue;
      }
      if (existsSync(source)) renameSync(source, `${file}.${i + 1}`);
    }
    renameSync(file, `${file}.1`);
    return true;
  });
  return rotated === true;
}

function removeBestEffort(file: string): void {
  bestEffort(
    "[events] remove oldest log rotation",
    () => unlinkSync(file),
    (e) => isErrno(e, "ENOENT"),
  );
}

/** JSON with `", "` and `": "` between members at every level, keys in insertion order and non-ASCII as written: the layout of the shared log's lines, which the shipped rsyslog filter matches (`"logger": "http"`, `"category": "http"`). */
function sharedLogJson(value: object): string {
  return stringifyExactInts(value, 1).replace(/\n */gu, (_space: string, at: number, all: string) =>
    all[at - 1] === "," ? " " : "",
  );
}

/** `extras` made safe for JSON: a value that cannot be serialised becomes its `repr` capped at 200 characters. */
function safeExtras(extras: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extras)) {
    let text: string | undefined;
    try {
      text = stringifyExactInts(value) as string | undefined;
    } catch (e) {
      if (!(e instanceof TypeError || e instanceof RangeError)) throw e;
    }
    safe[key] = text === undefined ? safeSlice(inspect(value), 0, 200) : value;
  }
  return safe;
}

/** Text of a `write_event` line: `ts, service, level, category, message, logger, pid`, then `live` and `extras` when present; separators `", "` and `": "`, which the shipped rsyslog filter matches (`"logger": "http"`). */
export function logLine(entry: LigneJournal, service: string): string {
  const record: Record<string, unknown> = {
    ts: Date.now() / 1000,
    service,
    level: entry.level,
    category: entry.category,
    message: safeSlice(entry.message, 0, 2000),
    logger: entry.logger,
    pid: process.pid,
  };
  if (entry.live === false) record["live"] = false;
  if (entry.extras && Object.keys(entry.extras).length) record["extras"] = safeExtras(entry.extras);
  return maskPreviewTokens(sharedLogJson(record)) + "\n";
}

/** Writer of a process's shared log: `close` releases its descriptor for good (later writes are ignored). */
export type LogWriter = EcrireJournal & { close(): void };

/** O_APPEND descriptor kept per writer (atomic under PIPE_BUF across processes), reopened after an error, a rotation or another process's rotation. */
class LogDescriptor {
  private fd: number | null = null;
  private closed = false;
  private writes = 0;
  private lastRevalidation = Number.NEGATIVE_INFINITY;
  private readonly file: string;
  private readonly maxBytes: number;

  constructor(file: string, maxBytes: number) {
    this.file = file;
    this.maxBytes = maxBytes;
  }

  /** `_open_log_fd_locked`: a folder removed while running is created again on reopening. */
  private open(): boolean {
    this.release();
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      this.fd = openSync(this.file, "a", modePartage(0o640));
      // IP addresses and accounts: never world-readable, not even a file left in 0644; main and the console append to it under the data group.
      const fd = this.fd;
      bestEffort("[events] restrict log file mode", () => {
        const st = fstatSync(fd);
        if (st.mode & 0o007 && st.uid === process.getuid?.()) fchmodSync(fd, modePartage(0o640));
      });
      return true;
    } catch (e) {
      warnThrottled("[events] open log file", e);
      this.fd = null;
      return false;
    }
  }

  release(): void {
    const fd = this.fd;
    this.fd = null;
    if (fd === null) return;
    bestEffort("[events] close log file", () => closeSync(fd));
  }

  /** Final close (process stop, replaced writer): later writes are ignored. */
  close(): void {
    this.closed = true;
    this.release();
  }

  /** `_write_line_locked`: a single retry on a fresh descriptor. */
  private append(bytes: Buffer): boolean {
    if (this.closed) return false;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      if ((this.fd === null || attempt === 1) && !this.open()) return false;
      try {
        writeSync(this.fd as number, bytes);
        return true;
      } catch (e) {
        lastError = e;
      }
    }
    warnThrottled("[events] write log line", lastError);
    return false;
  }

  /** `_revalidate_log_fd`: the path points to another inode (another process rotated) → reopen. */
  private revalidate(): void {
    if (this.fd === null) return;
    const fd = this.fd;
    const moved = bestEffort(
      "[events] revalidate log file",
      () => fstatSync(fd).ino !== statSync(this.file).ino,
      (e) => isErrno(e, "ENOENT"),
    );
    if (moved !== false) this.open();
  }

  /** `_maybe_rotate`: size checked every 256 lines, inode revalidated at the same pace or after 2 s. */
  write(line: string): void {
    if (!this.append(Buffer.from(line, "utf8"))) return;
    this.writes += 1;
    const check = this.writes % CHECK_EVERY_LINES === 0;
    const now = performance.now();
    const recheck = check || now - this.lastRevalidation >= REVALIDATE_MS;
    if (recheck) this.lastRevalidation = now;
    if (check && rotateIfFull(this.file, this.maxBytes)) this.release();
    if (recheck) this.revalidate();
  }
}

/** `write_event`: one line per event, a lone surrogate written as `?` (`errors="replace"`); never throws. */
export function sharedLogWriter(file: string, service: string, maxBytes = LOG_MAX_BYTES): LogWriter {
  const fd = new LogDescriptor(file, maxBytes);
  const write = (entry: LigneJournal): void => {
    let line: string;
    try {
      line = logLine(entry, service);
    } catch (e) {
      warnThrottled("[events] format log line", e);
      return;
    }
    fd.write(line);
  };
  return Object.assign(write, { close: () => fd.close() });
}
