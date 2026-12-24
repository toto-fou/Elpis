// SPDX-License-Identifier: MIT
/** apps/core/src/audit-log/state.ts — state of the security log for the console: folder and permissions, signature, volume, disk, clock, forwarding and certificates, writers, alerts; computed without blocking, kept 60 s. */
import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readdir, readFile, stat, statfs } from "node:fs/promises";
import { basename, join } from "node:path";

import { bestEffort, isErrno, tailleLisible, warnThrottled, trimEndChars } from "@elpis/common";
import { config } from "@elpis/config";
import type { EtatJournal } from "@elpis/contracts";
import { auditWriteState, AUDIT_FILE } from "@elpis/security";

import { detecterCentralisation, lireFichierBorne } from "./centralisation";
import { ouvrirFichierJournal } from "./recherche";
import type { EtatCentralisation } from "./centralisation";
import { lireReglagesJournal, vueReglages } from "./reglages";
import type { ReglagesJournalLus } from "./reglages";
import { jourLimite } from "./retention";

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

/** Incremented at each reset: a computation started before does not refill the cache with a stale state. */
let generation = 0;
let cache: { value: AuditLogState; expires: number } | null = null;
/** Shared computation in progress (state without option) and the generation where it started. */
let inFlight: { generation: number; promise: Promise<AuditLogState> } | null = null;
let clockCache: { value: boolean | null; expires: number } | null = null;

/** `timedatectl show -p NTPSynchronized --value`: true, false, or `null` if systemd does not answer within 2 s; kept 10 min. */
function clockSynchronized(): Promise<boolean | null> {
  if (clockCache && clockCache.expires > Date.now()) return Promise.resolve(clockCache.value);
  return new Promise((resolve) => {
    execFile("timedatectl", ["show", "-p", "NTPSynchronized", "--value"], { timeout: 2000 }, (e, out) => {
      const t = String(out ?? "").trim();
      const value = e ? null : t === "yes" ? true : t === "no" ? false : null;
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

/** "1 jour", "5 jours" (singular up to 1 included). */
const days = (n: number): string => `${n} jour${n > 1 ? "s" : ""}`;
/** "dans 3 jours", "aujourd'hui" at 0. */
const inDays = (n: number): string => (n === 0 ? "aujourd'hui" : `dans ${days(n)}`);
const fileCount = (n: number): string => `${n} fichier${n > 1 ? "s" : ""}`;

/** DD/MM/YYYY date of an ISO instant, in the server's local time (like the page, which shows the browser's local date). */
const readableDate = (iso: string): string => new Date(iso).toLocaleDateString("fr-FR");

/** Alerts of a state (stable ids and levels, readable French texts). */
export function alertsOf(e: Omit<AuditLogState, "alerts">, nowS: number): LogAlert[] {
  const a: LogAlert[] = [];
  const push = (id: string, level: AlertLevel, title: string, detail = ""): void =>
    void a.push({ id, level, title, detail });
  if (e.fallback_directory)
    push(
      "audit-fallback",
      "warn",
      "Journal de sécurité dans le dossier de repli",
      `${e.directory} : lancez « sudo ./elpis audit setup » pour le placer dans /var/lib/elpis/audit.`,
    );
  if (e.world_readable) push("audit-perms", "danger", "Journal de sécurité lisible par tous", e.directory);
  if (!e.signed)
    push(
      "audit-key",
      "warn",
      "Journal de sécurité non signé",
      "Clé de signature absente (/etc/elpis/audit.key) : « sudo ./elpis audit setup ».",
    );
  if (e.write_failures.count > 0 || e.writers.some((w) => (w.failures ?? 0) > 0))
    push(
      "audit-write",
      "danger",
      "Écritures du journal de sécurité en échec",
      e.write_failures.last_error ?? "Voir le journal des services.",
    );
  if (e.disk && e.disk.days_left !== null && e.disk.days_left < MIN_DISK_DAYS)
    push(
      "audit-disk",
      "danger",
      "Disque du journal bientôt plein",
      `Plein ${inDays(e.disk.days_left)} au rythme actuel (${tailleLisible(e.disk.free_bytes)} libres).`,
    );
  else if (e.disk && e.disk.total_bytes > 0 && e.disk.free_bytes / e.disk.total_bytes < 0.05)
    push("audit-disk", "warn", "Moins de 5 % d'espace libre pour le journal", e.directory);
  if (e.clock_synchronized === false)
    push(
      "audit-clock",
      "warn",
      "Horloge non synchronisée",
      "Configurez chrony sur le serveur de temps interne.",
    );
  const f = e.forwarding;
  if (f.expected && (f.agent === null || f.rule === null || f.active !== true))
    push(
      "audit-forwarding",
      "danger",
      "Centralisation attendue mais absente : purge suspendue",
      f.agent === null
        ? "Aucun agent syslog installé."
        : f.rule === null
          ? "Aucune règle Elpis."
          : f.active === null
            ? `État de ${f.agent} inconnu.`
            : `${f.agent} arrêté.`,
    );
  for (const c of f.certificates)
    if (c.days_left !== null && c.days_left < CERT_SOON_DAYS)
      push(
        `audit-cert-${c.role}`,
        c.days_left < 0 ? "danger" : "warn",
        c.days_left < 0
          ? "Certificat de centralisation expiré"
          : "Certificat de centralisation bientôt expiré",
        c.days_left < 0
          ? `${basename(c.path)} a expiré le ${readableDate(c.expires_at ?? "")}, depuis ${days(-c.days_left)}.`
          : `${basename(c.path)} expire le ${readableDate(c.expires_at ?? "")}, ${inDays(c.days_left)}.`,
      );
  for (const w of e.writers)
    if (!w.stopped && nowS - w.last_ts > WRITER_SILENCE_S)
      push(
        `audit-silent-${w.service}`,
        "warn",
        `Service ${w.service} silencieux dans le journal`,
        "Aucun battement depuis plus de deux heures.",
      );
  if (e.retention.invalid)
    push(
      "audit-settings",
      "danger",
      "Durée de conservation illisible : purge suspendue",
      "Corrigez security.audit.retention_days dans config.json, ou enregistrez la conservation depuis la console.",
    );
  if (e.retention.from_witness)
    push(
      "audit-settings-witness",
      "warn",
      "Réglages du journal absents de config.json",
      "Durée de conservation et centralisation attendue reprises du témoin du dossier du journal ; enregistrez-les depuis la console pour les réécrire dans config.json.",
    );
  if (e.retention.hold)
    push(
      "audit-hold",
      "info",
      "Gel de la purge du journal actif",
      [
        e.retention.hold_reason,
        e.retention.eligible_files
          ? `${fileCount(e.retention.eligible_files)} ${e.retention.eligible_files > 1 ? "gardés" : "gardé"} au-delà de la durée.`
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  return a;
}

/** Full state (kept 60 s without option, one computation at a time for concurrent calls); never throws, a failed probe leaves its field empty. */
export function securityLogState(o: StateOptions = {}): Promise<AuditLogState> {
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

async function computeState(o: StateOptions, shared: boolean): Promise<AuditLogState> {
  const startGeneration = generation;
  const t = (o.now ?? (() => Date.now() / 1000))();
  const writing = auditWriteState();
  const dir = writing.dossier;
  const settings = o.settings ?? lireReglagesJournal(dir);
  const read = o.read ?? ((chemin: string) => readFile(chemin, "utf8"));
  let dirUnreadable = false;
  const names = (
    await readdir(dir).catch((e: unknown) => {
      if (!isErrno(e, "ENOENT")) dirUnreadable = true;
      warnThrottled("[audit] audit folder unreadable, listed as empty", e);
      return [] as string[];
    })
  )
    .filter((n) => AUDIT_FILE.test(n))
    .sort();
  const sizes = await fileSizes(dir, names);
  const today = new Date(t * 1000).toISOString().slice(0, 10);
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
  const cutoff = jourLimite(t, settings.retention_days);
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
      certificates: await certificates(forwarding.regle, o.read ?? lireFichierBorne, read, t),
    },
    retention: {
      ...vueReglages(settings),
      eligible_files: names.filter((n) => (AUDIT_FILE.exec(n)?.[1] ?? "") < cutoff).length,
    },
    write_failures: { count: writing.echecs, last_error: writing.derniereErreur },
    writers,
    generated_at: t,
  };
  const alerts = alertsOf(state, t);
  if (dirUnreadable)
    alerts.unshift({
      id: "audit-folder-unreadable",
      level: "danger",
      title: "Dossier du journal de sécurité illisible",
      detail: "Le contenu du dossier ne peut pas être lu : les volumes affichés sont incomplets.",
    });
  const value: AuditLogState = { ...state, alerts };
  if (shared && startGeneration === generation) cache = { value, expires: Date.now() + CACHE_TTL_MS };
  return value;
}

export function forgetSecurityLogState(): void {
  generation += 1;
  cache = null;
  inFlight = null;
}
