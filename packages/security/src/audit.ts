// SPDX-License-Identifier: MIT
/** packages/security/src/audit.ts — daily JSONL security log: v1 format with fixed fields, each line signed (HMAC) and numbered per writer, atomic O_APPEND write. */
import { createHash, createHmac, createSecretKey, randomBytes } from "node:crypto";
import type { KeyObject } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fchownSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";

import {
  bestEffort,
  canonicalJson,
  DecimalJson,
  estCleEntiere,
  floatLiteral,
  modePartage,
} from "@elpis/common";
import { config } from "@elpis/config";

import { journalDe } from "./ports";
import { errnoIn } from "./trace";

const PIPE_BUF = 4096;
const PROD_DIR = "/var/lib/elpis/audit";
const ASCII_BLANKS = new Set([0x20, 0x09, 0x0a, 0x0d, 0x0b, 0x0c]);
/** Version of the line format (field `v`): incremented at any change of syntax or meaning. */
const AUDIT_VERSION = 1;
const HEARTBEAT_MS = 3_600_000;
/** Maximum length (code points) of `action`, `username` and `ip`. */
const MAX_FIELD = 256;
/** Non-blocking opens: a FIFO put in place of a file does not block the process (ENXIO without a reader, refused afterwards). */
const APPEND_FLAGS = constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const CREATE_FLAGS = APPEND_FLAGS | constants.O_CREAT | constants.O_EXCL;
const READ_FLAGS = constants.O_RDONLY | constants.O_NONBLOCK;

export type AuditOutcome = "success" | "failure" | "unknown";

/** Name of a log file (UTC day in group 1) and shape of a YYYY-MM-DD day. */
export const AUDIT_FILE = /^audit-(\d{4}-\d{2}-\d{2})\.jsonl$/u;
export const AUDIT_DAY = /^\d{4}-\d{2}-\d{2}$/u;

export interface AuditSettings {
  service?: string;
  auditDir: string;
  hmacKeyPath: string;
  /** Set by the installation (`ELPIS_AUDIT_KEY_REQUIRED=1`): an unusable key then raises the critical signal. */
  cleRequise?: boolean;
  maintenant?: () => number;
  hote?: string;
}

export interface AuditEvent {
  userId: number | null;
  username: string | null;
  action: string;
  details?: unknown;
  /** Absent: `failure` if the action ends with `.denied` or `.failed`, `success` otherwise. */
  outcome?: AuditOutcome;
  ip?: string | null;
}

interface State {
  service: string;
  dossier: string;
  cle: Buffer | null;
  cleHmac: KeyObject | null;
  kid: string | null;
  hote: string;
  maintenant: () => number;
}

/** Writer of this process: random identifier, number of the last written line, write failures. */
interface Writer {
  boot: string;
  seq: number;
  echecs: number;
  derniereErreur: string | null;
  battement: ReturnType<typeof setInterval> | null;
}

let state: State | null = null;
/** Today's file kept open (one open per day instead of one per event). */
let dayFile: { chemin: string; fd: number } | null = null;
const newWriter = (): Writer => ({
  boot: randomBytes(8).toString("hex"),
  seq: 0,
  echecs: 0,
  derniereErreur: null,
  battement: null,
});
let writer: Writer = newWriter();

function isPermissionError(e: unknown): boolean {
  const code = (e as { code?: unknown }).code;
  return code === "EACCES" || code === "EPERM";
}

const DIRECTORY_UNUSABLE = errnoIn("EACCES", "EPERM", "EROFS", "ENOENT", "ENOTDIR", "ELOOP", "ENOSPC");
const BAD_DESCRIPTOR = errnoIn("EBADF");

function isWritable(dir: string): boolean {
  if (!existsSync(dir)) return false;
  const test = join(dir, ".write_test");
  return (
    bestEffort(
      "audit: write probe of the audit directory",
      () => {
        closeSync(
          openSync(test, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NONBLOCK),
        );
        unlinkSync(test);
        return true;
      },
      DIRECTORY_UNUSABLE,
    ) ?? false
  );
}

/** Folder of the journal, never created here: `ELPIS_AUDIT_DIR`, else /var/lib/elpis/audit when `usable` (a service writes in it, a command only looks), else `<data>/logs/audit`. */
export function defaultAuditDir(env: NodeJS.ProcessEnv, usable = isWritable): string {
  return env["ELPIS_AUDIT_DIR"] || (usable(PROD_DIR) ? PROD_DIR : join(config.DATA_DIR, "logs", "audit"));
}

/** True when the installation requires a signing key (`ELPIS_AUDIT_KEY_REQUIRED=1`, set with `ELPIS_AUDIT_DIR` by `elpis`). */
export function auditKeyRequired(env: NodeJS.ProcessEnv): boolean {
  return env["ELPIS_AUDIT_KEY_REQUIRED"] === "1";
}

export function defaultAuditKeyPath(env: NodeJS.ProcessEnv): string {
  return env["ELPIS_AUDIT_KEY_PATH"] || "/etc/elpis/audit.key";
}

function stripAscii(b: Buffer): Buffer {
  let start = 0;
  let end = b.length;
  while (start < end && ASCII_BLANKS.has(b[start] ?? 0)) start++;
  while (end > start && ASCII_BLANKS.has(b[end - 1] ?? 0)) end--;
  return b.subarray(start, end);
}

/** Public identifier of a key (first 8 hex digits of its SHA-256): names the key without revealing it. */
export function keyId(cle: Buffer): string {
  return createHash("sha256").update(cle).digest("hex").slice(0, 8);
}

/** Keys whose read was refused (any error other than absence), reported once per path. */
const refusedKeys = new Set<string>();

const REASON_TEXTS = { missing: "missing", unreadable: "unreadable", too_short: "too short" } as const;

type NoKeyReason = "missing" | "unreadable" | "too_short";

/** Reads the key: the key (at least 32 bytes once ASCII blanks are stripped) or why there is none. */
function readKey(filePath: string): { cle: Buffer | null; motif: NoKeyReason | null } {
  let content: Buffer;
  try {
    content = readFileSync(filePath);
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { cle: null, motif: "missing" };
    if (!refusedKeys.has(filePath)) {
      refusedKeys.add(filePath);
      journalDe("audit").warn(
        `HMAC key of ${filePath} unreadable (${String(code)}): audit without HMAC${
          isPermissionError(e)
            ? " (key's group missing from this process? start it again from a new session)"
            : ""
        }`,
      );
    }
    return { cle: null, motif: "unreadable" };
  }
  const raw = stripAscii(content);
  if (raw.length >= 32) return { cle: raw, motif: null };
  journalDe("audit").warn(
    `HMAC key of ${filePath} too short (${raw.length} byte(s) < 32): audit without HMAC`,
  );
  return { cle: null, motif: "too_short" };
}

/** HMAC key of a file: at least 32 bytes once ASCII blanks are stripped, `null` otherwise (absent, refused, too short). */
export function readAuditKey(filePath: string): Buffer | null {
  return readKey(filePath).cle;
}

/** True when stderr is the systemd journal stream (`dev:ino` of JOURNAL_STREAM = those of descriptor 2). */
function isJournaldStream(): boolean {
  return (
    bestEffort(
      "audit: stat of stderr",
      () => {
        const st = fstatSync(2);
        return process.env["JOURNAL_STREAM"] === `${st.dev}:${st.ino}`;
      },
      BAD_DESCRIPTOR,
    ) ?? false
  );
}

/** The "unsigned log" signal is emitted only once per process. */
let keySignalSent = false;

/** Service, folder (created 0750, 0770 under the data group; never chmodded again: it may carry a read group) and HMAC key (unreadable = no HMAC). */
export function configureAudit(r: AuditSettings): void {
  closeDayFile();
  const created = mkdirSync(r.auditDir, { recursive: true, mode: modePartage(0o750) });
  if (created !== undefined) {
    try {
      chmodSync(r.auditDir, modePartage(0o750));
    } catch (e) {
      if (!isPermissionError(e)) throw e;
    }
  }
  const { cle, motif } = readKey(r.hmacKeyPath);
  state = {
    service: r.service || "main",
    dossier: r.auditDir,
    cle,
    cleHmac: cle ? createSecretKey(cle) : null,
    kid: cle ? keyId(cle) : null,
    hote: r.hote ?? hostname(),
    maintenant: r.maintenant ?? (() => Date.now() / 1000),
  };
  if (motif !== null && r.cleRequise && !keySignalSent) {
    keySignalSent = true;
    const prefix = isJournaldStream() ? "<2>" : "";
    process.stderr.write(
      `\n${prefix}[CRITICAL] Elpis security log NOT SIGNED (HMAC key ${REASON_TEXTS[motif]}: ` +
        `${r.hmacKeyPath}): the lines are written without a signature. Give the key back to this service ` +
        "(./elpis doctor), then restart it.\n\n",
    );
    auditEvent({
      userId: null,
      username: null,
      action: "audit.key.unavailable",
      outcome: "failure",
      details: { reason: motif },
    });
  }
}

/** Forgets the configuration and the writer (tests): the next event reconfigures from the environment. */
export function forgetAuditConfiguration(): void {
  if (writer.battement) clearInterval(writer.battement);
  closeDayFile();
  state = null;
  keySignalSent = false;
  writer = newWriter();
}

/** Without `configureAudit`, settings of the environment: a failure keeps the audit, without HMAC. */
function currentState(): State {
  if (state === null) {
    const service = (process.env["APP_SERVICE"] ?? "main").toLowerCase() || "main";
    const auditDir = defaultAuditDir(process.env);
    try {
      configureAudit({
        service,
        auditDir,
        hmacKeyPath: defaultAuditKeyPath(process.env),
        cleRequise: auditKeyRequired(process.env),
      });
    } catch {
      state = {
        service,
        dossier: auditDir,
        cle: null,
        cleHmac: null,
        kid: null,
        hote: hostname(),
        maintenant: () => Date.now() / 1000,
      };
    }
  }
  return state as State;
}

/** UTC day (file name) and RFC 3339 timestamp in milliseconds, in UTC (`Z`). */
function timestamps(t: number): { jour: string; time: string } {
  const time = new Date(Math.round(t * 1000)).toISOString();
  return { jour: time.slice(0, 10), time };
}

interface LogRecord {
  time: string;
  ts: number;
  /** `"host":…,"service":…,"boot":…` already serialized (see `headerJson`). */
  entete: string;
  seq: number;
  action: string;
  outcome: AuditOutcome;
  userId: number | null;
  username: string | null;
  ip: string | null;
}

/** Host, service and writer serialized once per configuration and per writer. */
let entete: { etat: State; ecrivain: Writer; texte: string } | null = null;
function headerJson(s: State): string {
  if (entete?.etat !== s || entete.ecrivain !== writer)
    entete = {
      etat: s,
      ecrivain: writer,
      texte: `"host":${canonicalJson(s.hote)},"service":${canonicalJson(s.service)},"boot":${canonicalJson(writer.boot)}`,
    };
  return entete.texte;
}

/** `JSON.rawJSON` (Node 21+), missing from the TypeScript 6 declarations. */
const rawJSON = (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON;
const OUT_OF_DOMAIN = new Error("details outside the domain of JSON.stringify");
const SURROGATE = /[\uD800-\uDFFF]/;

/** `clean` and key sorting in one copy that JSON.stringify writes as canonical JSON; throws OUT_OF_DOMAIN (integer, `__proto__` or lone-surrogate key, non-plain object, BigInt). */
function cleanSorted(v: unknown, depth: number): unknown {
  if (typeof v === "string") return v.isWellFormed() ? v : v.toWellFormed();
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    if (Number.isSafeInteger(v)) return v;
    return rawJSON(Number.isInteger(v) ? BigInt(v).toString() : floatLiteral(v));
  }
  if (v instanceof DecimalJson) return Number.isFinite(v.valeur) ? rawJSON(floatLiteral(v.valeur)) : null;
  if (v === null || v === undefined || typeof v === "boolean") return v;
  if (typeof v === "function" || typeof v === "symbol") return undefined;
  if (typeof v !== "object") throw OUT_OF_DOMAIN;
  if (depth >= 16) return "[…]";
  const proto: unknown = Object.getPrototypeOf(v);
  if (Array.isArray(v)) {
    if (proto !== Array.prototype) throw OUT_OF_DOMAIN;
    const out = new Array<unknown>(v.length);
    for (let i = 0; i < v.length; i++) out[i] = cleanSorted(v[i], depth + 1);
    return out;
  }
  if (
    (proto !== Object.prototype && proto !== null) ||
    typeof (v as { toJSON?: unknown }).toJSON === "function"
  )
    throw OUT_OF_DOMAIN;
  const keys = Object.keys(v);
  for (const k of keys) if (estCleEntiere(k) || k === "__proto__" || SURROGATE.test(k)) throw OUT_OF_DOMAIN;
  keys.sort();
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = cleanSorted((v as Record<string, unknown>)[k], depth + 1);
  return out;
}

/** Fast path of `jsonDetails` (exported for tests): `cleanSorted` then JSON.stringify; `null` outside the simple domain or on any exception. */
export function fastJsonDetails(details: unknown): string | null {
  return (
    bestEffort(
      "audit: fast serialization of details",
      () => {
        try {
          return (JSON.stringify(cleanSorted(details, 0)) as string | undefined) ?? null;
        } catch (e) {
          if (e === OUT_OF_DOMAIN) return null;
          throw e;
        }
      },
      (e) => e instanceof TypeError || e instanceof RangeError,
    ) ?? null
  );
}

/** Details as JSON text: the fast path, else `canonicalJson(clean(details))`, which returns its bytes or throws. */
const jsonDetails = (details: unknown): string => fastJsonDetails(details) ?? canonicalJson(clean(details));

/** v1 line: fields in a fixed order, compact JSON, `details` already serialized; `kid` present when the line is signed. */
function bodyV1(r: LogRecord, details: string, kid: string | null): string {
  return `{"v":${AUDIT_VERSION},"time":${canonicalJson(r.time)},"ts":${floatLiteral(r.ts)},${r.entete},"seq":${r.seq},"action":${canonicalJson(r.action)},"outcome":${canonicalJson(r.outcome)},"user_id":${canonicalJson(r.userId)},"username":${canonicalJson(r.username)},"ip":${canonicalJson(r.ip)},"details":${details}${kid === null ? "" : `,"kid":${canonicalJson(kid)}`}}`;
}

/** HMAC-SHA256 signature of the body, added as the last field: verification removes `,"hmac":"…"` and recomputes without re-serializing. */
function lineV1(r: LogRecord, details: string, cle: KeyObject | null, kid: string | null): Buffer {
  const body = bodyV1(r, details, cle ? kid : null);
  if (!body.isWellFormed()) throw new Error("UTF-16 half pair: line that cannot be encoded in UTF-8");
  if (!cle) return Buffer.from(`${body}\n`, "utf8");
  const hmac = createHmac("sha256", cle).update(body, "utf8").digest("hex");
  return Buffer.from(`${body.slice(0, -1)},"hmac":"${hmac}"}\n`, "utf8");
}

/** Outcome of an action without an explicit one: `.denied` and `.failed` fail. */
export function defaultOutcome(action: string): AuditOutcome {
  return /\.(denied|failed)$/u.test(action) ? "failure" : "success";
}

/** Value ready to serialize: well-formed texts (keys included), non-finite numbers as `null`, bounded depth. */
function clean(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return v.isWellFormed() ? v : v.toWellFormed();
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof DecimalJson) return Number.isFinite(v.valeur) ? v : null;
  if (v === null || typeof v !== "object") return v;
  if (depth >= 16) return "[…]";
  if (Array.isArray(v)) return v.map((x) => clean(x, depth + 1));
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k.isWellFormed() ? k : k.toWellFormed()] = clean(x, depth + 1);
  return out;
}

const bounded = (v: string | null | undefined): string | null =>
  v == null ? null : boundedText(v, MAX_FIELD);

function closeDayFile(): void {
  if (dayFile === null) return;
  const openFd = dayFile.fd;
  dayFile = null;
  bestEffort("audit: close of the day file", () => closeSync(openFd), BAD_DESCRIPTOR);
}

/** Today's file opened without following a link: created 0640 (0660 under the data group: the three services append; given to the folder's owner if root) or reopened if removed; refused unless a regular file with a single link. */
function dayFd(dir: string, day: string): number {
  const filePath = `${dir}/audit-${day}.jsonl`;
  if (dayFile !== null && dayFile.chemin === filePath) {
    const openFd = dayFile.fd;
    if (bestEffort("audit: stat of the open day file", () => fstatSync(openFd).nlink > 0, BAD_DESCRIPTOR))
      return openFd;
  }
  closeDayFile();
  let fd: number;
  let created = false;
  try {
    fd = openSync(filePath, CREATE_FLAGS, modePartage(0o640));
    created = true;
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "ENOENT") {
      mkdirSync(dir, { recursive: true, mode: modePartage(0o750) });
      fd = openSync(filePath, CREATE_FLAGS, modePartage(0o640));
      created = true;
    } else if (code === "EEXIST") fd = openSync(filePath, APPEND_FLAGS);
    else throw e;
  }
  const st = fstatSync(fd);
  if (!st.isFile() || st.nlink !== 1) {
    closeSync(fd);
    throw new Error(`${filePath}: not a regular file with a single link`);
  }
  if (created) {
    bestEffort(
      "audit: permissions of the new day file",
      () => {
        fchmodSync(fd, modePartage(0o640));
        // Created by a root process (administration command): given to the folder's owner.
        if (process.getuid?.() === 0) {
          const d = statSync(dir);
          fchownSync(fd, d.uid, d.gid);
        }
      },
      errnoIn("EPERM"),
    );
  }
  dayFile = { chemin: filePath, fd };
  return fd;
}

/** One v1 line in audit-YYYY-MM-DD.jsonl (UTC day), in a single O_APPEND write; never throws. */
export function auditEvent(e: AuditEvent): void {
  try {
    const s = currentState();
    const t = s.maintenant();
    const { jour: day, time } = timestamps(t);
    const r: LogRecord = {
      time,
      ts: t,
      entete: headerJson(s),
      seq: writer.seq + 1,
      action: bounded(e.action) ?? "",
      outcome: e.outcome ?? defaultOutcome(e.action),
      userId: typeof e.userId === "number" && Number.isFinite(e.userId) ? e.userId : null,
      username: bounded(e.username),
      ip: bounded(e.ip ?? null),
    };
    let bytes: Buffer;
    try {
      const detailsText = jsonDetails(e.details ?? {});
      bytes = lineV1(r, detailsText, s.cleHmac, s.kid);
      if (bytes.length > PIPE_BUF) {
        const summary = {
          _truncated: true,
          _orig_len: bytes.length,
          summary: boundedText(detailsText, 500),
        };
        bytes = lineV1(r, canonicalJson(summary), s.cleHmac, s.kid);
      }
      if (bytes.length > PIPE_BUF) {
        r.username = boundedText(r.username ?? "", 32) || null;
        r.ip = boundedText(r.ip ?? "", 64) || null;
        r.action = boundedText(r.action, 64);
        bytes = lineV1(r, canonicalJson({ _truncated: true, _orig_len: bytes.length }), s.cleHmac, s.kid);
      }
    } catch (error) {
      // Line impossible to serialize: a minimal line keeps the trace (and number) of the event.
      r.action = "audit.event.lost";
      r.outcome = "unknown";
      r.username = null;
      r.ip = null;
      const lost = {
        action: boundedText(e.action, 64),
        error: boundedText(error instanceof Error ? error.message : String(error), 200),
      };
      bytes = lineV1(r, canonicalJson(lost), s.cleHmac, s.kid);
    }
    const written = writeSync(dayFd(s.dossier, day), bytes);
    if (written !== bytes.length) throw new Error(`partial write (${written}/${bytes.length} bytes)`);
    writer.seq = r.seq;
  } catch (error) {
    writer.echecs += 1;
    writer.derniereErreur = error instanceof Error ? error.message : String(error);
    try {
      // Fallback line on stderr: the lost event stays at least visible in the process log.
      journalDe("audit").error(
        `audit_event failed (non-blocking): action=${e.action} user_id=${String(e.userId)}`,
        error,
      );
    } catch {
      process.stderr.write("audit: an event failed and the journal is unavailable\n");
    }
  }
}

/** State of the writer for the console: folder, signature, number of the last line, failures. */
export function auditWriteState(): {
  dossier: string;
  service: string;
  signe: boolean;
  kid: string | null;
  boot: string;
  seq: number;
  echecs: number;
  derniereErreur: string | null;
} {
  const s = currentState();
  return {
    dossier: s.dossier,
    service: s.service,
    signe: s.cle !== null,
    kid: s.kid,
    boot: writer.boot,
    seq: writer.seq,
    echecs: writer.echecs,
    derniereErreur: writer.derniereErreur,
  };
}

/** Well-formed text (lone surrogates replaced) cut at `max` code points: never a split character. */
export function boundedText(text: string, max: number): string {
  const clean = text.toWellFormed();
  if (clean.length <= max) return clean;
  let n = 0;
  let end = 0;
  for (const c of clean) {
    if (n === max) break;
    n += 1;
    end += c.length;
  }
  return clean.slice(0, end);
}

/** Signing key of this process (log verification by the console); `null` without a key. */
export function currentAuditKey(): Buffer | null {
  return currentState().cle;
}

/** Fingerprint of a typed identifier matching no account: attempts can be correlated without keeping the text (often a password typed in the wrong field). */
export function identifierFingerprint(nom: string): string {
  const cle = currentState().cleHmac;
  const h = cle ? createHmac("sha256", cle) : createHash("sha256");
  return h.update(`identifiant:${nom}`, "utf8").digest("hex").slice(0, 16);
}

/** Last v1 line of a previous writer of this host and service at the end of today's and yesterday's files (at most 256 KiB read per file). */
function lastKnownLine(s: State): { boot: string; seq: number } | null {
  const t = s.maintenant();
  for (const day of [timestamps(t).jour, timestamps(t - 86_400).jour]) {
    const filePath = `${s.dossier}/audit-${day}.jsonl`;
    let fd: number;
    try {
      fd = openSync(filePath, READ_FLAGS);
    } catch {
      continue;
    }
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) continue;
      const size = st.size;
      const n = Math.min(size, 256 * 1024);
      const buffer = Buffer.alloc(n);
      readSync(fd, buffer, 0, n, size - n);
      for (const text of buffer.toString("utf8").split("\n").reverse()) {
        if (!text.startsWith('{"v":')) continue;
        try {
          const rec = JSON.parse(text) as Record<string, unknown>;
          if (
            rec["host"] === s.hote &&
            rec["service"] === s.service &&
            typeof rec["boot"] === "string" &&
            rec["boot"] !== writer.boot
          )
            return { boot: rec["boot"], seq: Number(rec["seq"]) };
        } catch {
          continue;
        }
      }
    } catch {
      continue;
    } finally {
      closeSync(fd);
    }
  }
  return null;
}

/** Start of this process's writing (`audit.writer.start`, with the last known line of the previous one), then a heartbeat per hour. */
export function startAudit(): void {
  const s = currentState();
  const previous = lastKnownLine(s);
  auditEvent({
    userId: null,
    username: null,
    action: "audit.writer.start",
    details: { pid: process.pid, prev: previous },
  });
  if (writer.battement) clearInterval(writer.battement);
  writer.battement = setInterval(() => {
    auditEvent({
      userId: null,
      username: null,
      action: "audit.writer.heartbeat",
      details: { pid: process.pid, failures: writer.echecs },
    });
  }, HEARTBEAT_MS);
  writer.battement.unref?.();
}

const beforeStop = new Set<() => void>();

/** Callback run by `stopAudit` before the end line (pending burst summaries); returns its unregistration. */
export function beforeAuditStop(f: () => void): () => void {
  beforeStop.add(f);
  return () => beforeStop.delete(f);
}

/** Clean end of writing (`audit.writer.stop`): a writer without it stopped abruptly or is still running. */
export function stopAudit(): void {
  if (writer.battement) clearInterval(writer.battement);
  writer.battement = null;
  try {
    for (const f of beforeStop) bestEffort("audit: before-stop callback", f);
  } finally {
    auditEvent({ userId: null, username: null, action: "audit.writer.stop", details: { pid: process.pid } });
    closeDayFile();
  }
}

/** SHA-256 fingerprint and size of the code, never the code. */
export function auditCodeExec(e: {
  userId: number;
  username: string;
  kind: string;
  code: string;
  pipelineId: number | null;
  runId: string;
  nodeId: string;
  executor: string;
  extra?: Record<string, unknown> | null;
}): void {
  const fingerprint = createHash("sha256")
    .update(e.code.replace(/[\uD800-\uDFFF]/gu, "?"), "utf8")
    .digest("hex");
  auditEvent({
    userId: e.userId,
    username: e.username,
    action: `code.exec.${e.kind}`,
    details: {
      code_sha256: fingerprint,
      code_len: Array.from(e.code).length,
      pipeline_id: e.pipelineId,
      run_id: e.runId,
      node_id: e.nodeId,
      executor: e.executor,
      ...(e.extra ?? {}),
    },
  });
}

/** Successful or refused login, logout; user agent bounded to 200 characters. */
export function auditLogin(e: {
  userId: number | null;
  username: string | null;
  ip?: string | null;
  userAgent?: string | null;
  success?: boolean;
  reason?: string | null;
  /** Method of a successful login (`password`, `oidc:<id>`). */
  loginMethod?: string | null;
  /** Fingerprint of the typed account when it does not exist (see `identifierFingerprint`). */
  identifierHash?: string | null;
}): void {
  auditEvent({
    userId: e.userId,
    username: e.username,
    action: (e.success ?? true) ? "auth.login" : "auth.login.denied",
    ip: e.ip ?? null,
    details: {
      user_agent: Array.from(e.userAgent || "")
        .slice(0, 200)
        .join(""),
      reason: e.reason ?? null,
      ...(e.loginMethod ? { login_method: e.loginMethod } : {}),
      ...(e.identifierHash ? { identifier_hash: e.identifierHash } : {}),
    },
  });
}
