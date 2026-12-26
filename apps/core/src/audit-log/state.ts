// SPDX-License-Identifier: MIT
/** apps/core/src/audit-log/state.ts — state of the security log for the console: folder and permissions, signature, volume, disk, clock, forwarding and certificates, writers, alerts; computed without blocking, kept 60 s. */
import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readdir, readFile, stat, statfs } from "node:fs/promises";
import { basename, join } from "node:path";

import { bestEffort, isErrno, scaledSize, warnThrottled, trimEndChars } from "@elpis/common";
import { config } from "@elpis/config";
import type { EtatJournal } from "@elpis/contracts";
import { formatsFor } from "@elpis/i18n";
import type { TextKey } from "@elpis/i18n";
import { auditWriteState, AUDIT_FILE } from "@elpis/security";

import { detecterCentralisation, lireFichierBorne } from "./centralisation";
import { ouvrirFichierJournal } from "./recherche";
import type { EtatCentralisation } from "./centralisation";
import { lireReglagesJournal, vueReglages } from "./reglages";
import type { ReglagesJournalLus } from "./reglages";
import { jourLimite } from "./retention";
import { currentLanguage, t } from "../language";

const CACHE_TTL_MS = 60_000;
const STAT_BATCH = 64;
const CLOCK_TTL_MS = 10 * 60_000;
const TAIL_BYTES = 256 * 1024;
const MIN_DISK_DAYS = 7;
const CERT_SOON_DAYS = 30;
const WRITER_SILENCE_S = 2 * 3600 + 600;

export type AuditLogState = EtatJournal;
type LogAlert = AuditLogState["alerts"][number];
type AlertLevel = LogAlert["level"];
type LogCertificate = AuditLogState["forwarding"]["certificates"][number];
type LogWriter = AuditLogState["writers"][number];

interface StateOptions {
  now?: () => number;
  forwarding?: () => Promise<EtatCentralisation>;
  clock?: () => Promise<boolean | null>;
  settings?: ReglagesJournalLus;
  /** Reads a rule or certificate file (tests). */
  read?: (chemin: string) => Promise<string>;
}

/** What the probes read; its alerts are texts, written at each reading. */
interface MeasuredState {
  readonly state: Omit<AuditLogState, "alerts">;
  readonly folderUnreadable: boolean;
}

/** Incremented at each reset: a computation started before does not refill the cache with a stale state. */
let generation = 0;
let cache: { value: MeasuredState; expires: number } | null = null;
/** Shared computation in progress (state without option) and the generation where it started. */
let inFlight: { generation: number; promise: Promise<MeasuredState> } | null = null;
let clockCache: { value: boolean | null; expires: number } | null = null;

/** `timedatectl show -p NTPSynchronized --value`: true, false, or `null` if systemd does not answer within 2 s; kept 10 min. */
function clockSynchronized(): Promise<boolean | null> {
  if (clockCache && clockCache.expires > Date.now()) return Promise.resolve(clockCache.value);
  return new Promise((resolve) => {
    execFile("timedatectl", ["show", "-p", "NTPSynchronized", "--value"], { timeout: 2000 }, (e, out) => {
      const answer = String(out ?? "").trim();
      const value = e ? null : answer === "yes" ? true : answer === "no" ? false : null;
      clockCache = { value, expires: Date.now() + CLOCK_TTL_MS };
      resolve(value);
    });
  });
}

/** Certificates named by the forwarding rule (CA and client certificate, rule read up to 256 KiB), commented lines ignored. */
async function certificates(
  rule: string | null,
  readRule: (chemin: string) => Promise<string | null>,
  read: (chemin: string) => Promise<string>,
  nowS: number,
): Promise<LogCertificate[]> {
  if (rule === null) return [];
  const text = (await bestEffort("[audit] forwarding rule unreadable", () => readRule(rule))) ?? null;
  if (text === null) return [];
  const seen = new Map<string, "ca" | "client">();
  for (const line of text.split("\n")) {
    if (/^\s*#/u.test(line)) continue;
    for (const m of line.matchAll(/\b(CAFile|caCert|CertFile|myCert)\s*=\s*"([^"]+)"/giu)) {
      const role = /^ca/iu.test(m[1] as string) ? "ca" : "client";
      seen.set(m[2] as string, role);
    }
  }
  const out: LogCertificate[] = [];
  for (const [path, role] of seen) {
    try {
      const end = Date.parse(new X509Certificate(await read(path)).validTo) / 1000;
      out.push({
        path,
        role,
        readable: true,
        expires_at: new Date(end * 1000).toISOString(),
        days_left: Math.floor((end - nowS) / 86_400),
      });
    } catch {
      out.push({ path, role, readable: false, expires_at: null, days_left: null });
    }
  }
  return out;
}

/** Last line of each writer (host, service) at the end of today's and yesterday's files. */
async function lastWriters(dir: string, names: readonly string[]): Promise<LogWriter[]> {
  const byKey = new Map<string, LogWriter>();
  for (const name of names.slice(-2)) {
    let fh;
    try {
      fh = await ouvrirFichierJournal(join(dir, name));
    } catch (e) {
      warnThrottled("[audit] audit file not opened for writer detection", e);
      continue;
    }
    if (fh === null) continue;
    try {
      const size = (await fh.stat()).size;
      const n = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(n);
      await fh.read(buffer, 0, n, size - n);
      for (const text of buffer.toString("utf8").split("\n")) {
        if (!text.startsWith('{"v":')) continue;
        let r: Record<string, unknown>;
        try {
          r = JSON.parse(text) as Record<string, unknown>;
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
          continue;
        }
        const host = String(r["host"] ?? "");
        const service = String(r["service"] ?? "");
        const ts = typeof r["ts"] === "number" ? r["ts"] : 0;
        const key = `${host}|${service}`;
        const previous = byKey.get(key);
        if (previous && previous.last_ts > ts) continue;
        const action = String(r["action"] ?? "");
        const d = (r["details"] ?? {}) as Record<string, unknown>;
        byKey.set(key, {
          host,
          service,
          boot: String(r["boot"] ?? ""),
          last_ts: ts,
          last_action: action,
          failures:
            action === "audit.writer.heartbeat" && typeof d["failures"] === "number"
              ? d["failures"]
              : (previous?.failures ?? null),
          stopped: action === "audit.writer.stop",
        });
      }
    } finally {
      await fh.close();
    }
  }
  return [...byKey.values()].sort((a, b) => (a.service < b.service ? -1 : 1));
}

/** "in 3 days", "today" at 0. */
const inDays = (n: number): string =>
  n === 0 ? t("server:security_log.today") : t("server:security_log.in_days", { count: n });

/** Day of an ISO instant, in the server's local time (like the page, which shows the browser's local date). */
const readableDate = (iso: string): string => formatsFor(currentLanguage()).date(iso);

const UNITS: readonly TextKey[] = [
  "admin:common.units.byte",
  "admin:common.units.kibibyte",
  "admin:common.units.mebibyte",
  "admin:common.units.gibibyte",
  "admin:common.units.tebibyte",
];

/** A size in binary units as the language writes it, one decimal under 10. */
function binarySize(bytes: number): string {
  const { value, rank } = scaledSize(bytes);
  const text = formatsFor(currentLanguage()).number(value, {
    maximumFractionDigits: value < 10 && rank > 0 ? 1 : 0,
    useGrouping: false,
  });
  return `${text} ${t(UNITS[rank] ?? "admin:common.units.byte")}`;
}

/** Alerts of a state (stable ids and levels, texts in the language of who reads them). */
export function alertsOf(e: Omit<AuditLogState, "alerts">, nowS: number): LogAlert[] {
  const a: LogAlert[] = [];
  const push = (id: string, level: AlertLevel, title: string, detail = ""): void =>
    void a.push({ id, level, title, detail });
  if (e.fallback_directory)
    push(
      "audit-fallback",
      "warn",
      t("server:security_log.fallback"),
      t("server:security_log.fallback_detail", { directory: e.directory }),
    );
  if (e.world_readable) push("audit-perms", "danger", t("server:security_log.world_readable"), e.directory);
  if (!e.signed)
    push("audit-key", "warn", t("server:security_log.unsigned"), t("server:security_log.unsigned_detail"));
  if (e.write_failures.count > 0 || e.writers.some((w) => (w.failures ?? 0) > 0))
    push(
      "audit-write",
      "danger",
      t("server:security_log.write_failures"),
      e.write_failures.last_error ?? t("server:security_log.see_service_log"),
    );
  if (e.disk && e.disk.days_left !== null && e.disk.days_left < MIN_DISK_DAYS)
    push(
      "audit-disk",
      "danger",
      t("server:security_log.disk_full_soon"),
      t("server:security_log.disk_full_soon_detail", {
        when: inDays(e.disk.days_left),
        size: binarySize(e.disk.free_bytes),
      }),
    );
  else if (e.disk && e.disk.total_bytes > 0 && e.disk.free_bytes / e.disk.total_bytes < 0.05)
    push("audit-disk", "warn", t("server:security_log.disk_low"), e.directory);
  if (e.clock_synchronized === false)
    push("audit-clock", "warn", t("server:security_log.clock"), t("server:security_log.clock_detail"));
  const f = e.forwarding;
  if (f.expected && (f.agent === null || f.rule === null || f.active !== true))
    push(
      "audit-forwarding",
      "danger",
      t("server:security_log.forwarding_missing"),
      f.agent === null
        ? t("server:security_log.no_agent")
        : f.rule === null
          ? t("server:security_log.no_rule")
          : f.active === null
            ? t("server:security_log.agent_unknown", { agent: f.agent })
            : t("server:security_log.agent_stopped", { agent: f.agent }),
    );
  for (const c of f.certificates)
    if (c.days_left !== null && c.days_left < CERT_SOON_DAYS)
      push(
        `audit-cert-${c.role}`,
        c.days_left < 0 ? "danger" : "warn",
        c.days_left < 0
          ? t("server:security_log.certificate_expired")
          : t("server:security_log.certificate_expires_soon"),
        c.days_left < 0
          ? t("server:security_log.certificate_expired_detail", {
              count: -c.days_left,
              file: basename(c.path),
              date: readableDate(c.expires_at ?? ""),
            })
          : t("server:security_log.certificate_expires_detail", {
              file: basename(c.path),
              date: readableDate(c.expires_at ?? ""),
              when: inDays(c.days_left),
            }),
      );
  for (const w of e.writers)
    if (!w.stopped && nowS - w.last_ts > WRITER_SILENCE_S)
      push(
        `audit-silent-${w.service}`,
        "warn",
        t("server:security_log.silent_service", { service: w.service }),
        t("server:security_log.silent_service_detail"),
      );
  if (e.retention.invalid)
    push(
      "audit-settings",
      "danger",
      t("server:security_log.retention_invalid"),
      t("server:security_log.retention_invalid_detail"),
    );
  if (e.retention.from_witness)
    push(
      "audit-settings-witness",
      "warn",
      t("server:security_log.settings_missing"),
      t("server:security_log.settings_missing_detail"),
    );
  if (e.retention.hold)
    push(
      "audit-hold",
      "info",
      t("server:security_log.hold"),
      [
        e.retention.hold_reason,
        e.retention.eligible_files
          ? t("server:security_log.hold_files", { count: e.retention.eligible_files })
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  return a;
}

/** Full state, its alerts in the language of who asks; never throws, a failed probe leaves its field empty. */
export async function securityLogState(o: StateOptions = {}): Promise<AuditLogState> {
  const { state, folderUnreadable } = await measuredState(o);
  const alerts = alertsOf(state, state.generated_at);
  if (folderUnreadable)
    alerts.unshift({
      id: "audit-folder-unreadable",
      level: "danger",
      title: t("server:security_log.folder_unreadable"),
      detail: t("server:security_log.folder_unreadable_detail"),
    });
  return { ...state, alerts };
}

/** What the probes read, kept 60 s without option, one computation at a time for concurrent calls. */
function measuredState(o: StateOptions): Promise<MeasuredState> {
  if (Object.keys(o).length !== 0) return computeState(o, false);
  if (cache && cache.expires > Date.now()) return Promise.resolve(cache.value);
  if (inFlight && inFlight.generation === generation) return inFlight.promise;
  const current: typeof inFlight = { generation, promise: computeState(o, true) };
  inFlight = current;
  const release = (): void => {
    if (inFlight === current) inFlight = null;
  };
  current.promise.then(release, release);
  return current.promise;
}

/** File sizes by batches of 64 parallel `stat` (an unreadable file counts 0). */
async function fileSizes(dir: string, names: readonly string[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  for (let i = 0; i < names.length; i += STAT_BATCH) {
    const batch = names.slice(i, i + STAT_BATCH);
    const measured = await Promise.all(
      batch.map((n) =>
        stat(join(dir, n)).then(
          (s) => s.size,
          (e: unknown) => {
            if (!isErrno(e, "ENOENT")) warnThrottled("[audit] audit file size unreadable, counted as 0", e);
            return 0;
          },
        ),
      ),
    );
    batch.forEach((n, j) => sizes.set(n, measured[j] ?? 0));
  }
  return sizes;
}

async function computeState(o: StateOptions, shared: boolean): Promise<MeasuredState> {
  const startGeneration = generation;
  const now = (o.now ?? (() => Date.now() / 1000))();
  const writing = auditWriteState();
  const dir = writing.dossier;
  const settings = o.settings ?? lireReglagesJournal(dir);
  const read = o.read ?? ((chemin: string) => readFile(chemin, "utf8"));
  let folderUnreadable = false;
  const names = (
    await readdir(dir).catch((e: unknown) => {
      if (!isErrno(e, "ENOENT")) folderUnreadable = true;
      warnThrottled("[audit] audit folder unreadable, listed as empty", e);
      return [] as string[];
    })
  )
    .filter((n) => AUDIT_FILE.test(n))
    .sort();
  const sizes = await fileSizes(dir, names);
  const today = new Date(now * 1000).toISOString().slice(0, 10);
  const completeDays = names.filter((n) => (AUDIT_FILE.exec(n)?.[1] ?? "") < today).slice(-7);
  const average = completeDays.length
    ? Math.round(completeDays.reduce((s, n) => s + (sizes.get(n) ?? 0), 0) / completeDays.length)
    : null;
  const st = (await bestEffort("[audit] audit folder stat", () => stat(dir))) ?? null;
  const fs = (await bestEffort("[audit] audit folder statfs", () => statfs(dir))) ?? null;
  const free = fs ? Number(fs.bavail) * Number(fs.bsize) : 0;
  const [forwarding, clock, writers] = await Promise.all([
    (o.forwarding ?? (() => detecterCentralisation({ dossierAudit: dir })))(),
    (o.clock ?? clockSynchronized)(),
    lastWriters(dir, names),
  ]);
  const cutoff = jourLimite(now, settings.retention_days);
  const state: Omit<AuditLogState, "alerts"> = {
    directory: dir,
    fallback_directory: trimEndChars(dir, "/") === join(config.DATA_DIR, "logs", "audit"),
    mode: st ? (st.mode & 0o7777).toString(8).padStart(4, "0") : null,
    group_id: st ? st.gid : null,
    world_readable: st ? (st.mode & 0o004) !== 0 : false,
    signed: writing.signe,
    kid: writing.kid,
    files: names.length,
    bytes: [...sizes.values()].reduce((s, v) => s + v, 0),
    oldest: AUDIT_FILE.exec(names[0] ?? "")?.[1] ?? null,
    newest: AUDIT_FILE.exec(names.at(-1) ?? "")?.[1] ?? null,
    daily_avg_bytes: average,
    disk: fs
      ? {
          free_bytes: free,
          total_bytes: Number(fs.blocks) * Number(fs.bsize),
          days_left: average ? Math.floor(free / average) : null,
        }
      : null,
    clock_synchronized: clock,
    forwarding: {
      expected: settings.forwarding_expected,
      agent: forwarding.agent,
      active: forwarding.actif,
      rule: forwarding.regle,
      collector: forwarding.envoi?.collecteur ?? null,
      transport: forwarding.envoi?.transport ?? null,
      queue: forwarding.envoi?.file
        ? {
            type: forwarding.envoi.file.type,
            file: forwarding.envoi.file.fichier,
            max_disk: forwarding.envoi.file.max_disque,
          }
        : null,
      certificates: await certificates(forwarding.regle, o.read ?? lireFichierBorne, read, now),
    },
    retention: {
      ...vueReglages(settings),
      eligible_files: names.filter((n) => (AUDIT_FILE.exec(n)?.[1] ?? "") < cutoff).length,
    },
    write_failures: { count: writing.echecs, last_error: writing.derniereErreur },
    writers,
    generated_at: now,
  };
  const value: MeasuredState = { state, folderUnreadable };
  if (shared && startGeneration === generation) cache = { value, expires: Date.now() + CACHE_TTL_MS };
  return value;
}

export function forgetSecurityLogState(): void {
  generation += 1;
  cache = null;
  inFlight = null;
}
