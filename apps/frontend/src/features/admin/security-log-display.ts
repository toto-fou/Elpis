// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/security-log-display.ts — Logs › Security: action labels, summary of the details, text and anomalies of a check result, cells of the status banner. */
import type { EtatJournal, EvenementJournal, VerificationJournal } from "@elpis/contracts";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { isObject } from "../../utils/json-read";
import { formatBytes } from "./formats";
import { localDateTime, formatServerDay } from "./timestamps";

export const ACTION_KEYS: Readonly<Record<string, TextKey>> = Object.freeze({
  "auth.login": "admin:security_log.actions.auth_login",
  "auth.login.denied": "admin:security_log.actions.auth_login_denied",
  "auth.logout": "admin:security_log.actions.auth_logout",
  "auth.role.denied": "admin:security_log.actions.auth_role_denied",
  "auth.csrf.denied": "admin:security_log.actions.auth_csrf_denied",
  "auth.access.revoke.failed": "admin:security_log.actions.auth_access_revoke_failed",
  "code.exec.tools.shell": "admin:security_log.actions.code_exec_tools_shell",
  "user.sandbox.mode": "admin:security_log.actions.user_sandbox_mode",
  "sandbox.egress": "admin:security_log.actions.sandbox_egress",
  "sandbox.egress.denied": "admin:security_log.actions.sandbox_egress_denied",
  "token.create": "admin:security_log.actions.token_create",
  "oauth.authorize": "admin:security_log.actions.oauth_authorize",
  "admin.config.patch": "admin:security_log.actions.admin_config_patch",
  "admin.user.create": "admin:security_log.actions.admin_user_create",
  "admin.user.role": "admin:security_log.actions.admin_user_role",
  "admin.user.groups": "admin:security_log.actions.admin_user_groups",
  "admin.group.create": "admin:security_log.actions.admin_group_create",
  "admin.user.password_reset": "admin:security_log.actions.admin_user_password_reset",
  "admin.restart": "admin:security_log.actions.admin_restart",
  "admin.security.https": "admin:security_log.actions.admin_security_https",
  "admin.security.sessions.revoke_user": "admin:security_log.actions.admin_security_sessions_revoke_user",
  "admin.backup.start": "admin:security_log.actions.admin_backup_start",
  "admin.backup.cancel": "admin:security_log.actions.admin_backup_cancel",
  "admin.backup.download": "admin:security_log.actions.admin_backup_download",
  "admin.llm_traffic.read": "admin:security_log.actions.admin_llm_traffic_read",
  "admin.metrics.export": "admin:security_log.actions.admin_metrics_export",
  "admin.audit.settings": "admin:security_log.actions.admin_audit_settings",
  "admin.audit.search": "admin:security_log.actions.admin_audit_search",
  "admin.audit.export": "admin:security_log.actions.admin_audit_export",
  "admin.audit.verify": "admin:security_log.actions.admin_audit_verify",
  "audit.test": "admin:security_log.actions.audit_test",
  "audit.purge": "admin:security_log.actions.audit_purge",
  "audit.writer.start": "admin:security_log.actions.audit_writer_start",
  "audit.writer.heartbeat": "admin:security_log.actions.audit_writer_heartbeat",
  "audit.writer.stop": "admin:security_log.actions.audit_writer_stop",
  "audit.key.unavailable": "admin:security_log.actions.audit_key_unavailable",
});

/** Label of an action in the interface language, or "" for an unknown one. */
export function actionLabel(action: string): string {
  const key = ACTION_KEYS[action];
  return key ? t(key) : "";
}

const isMarker = (action: string): boolean => action.startsWith("audit.writer.");

/** Style of the Action column: refusals in red, markers and purge in grey. */
export function actionClass(action: string): string {
  if (/\.(denied|failed)$/u.test(action) || action === "audit.key.unavailable")
    return "sup-secu-action--refus";
  return isMarker(action) || action === "audit.purge" ? "sup-secu-action--sys" : "";
}

const FIELDS_TECHNICAL = new Set([
  "user_agent",
  "code_sha256",
  "repeated",
  "first_ts",
  "last_ts",
  "window_s",
]);

/** Summary of a row for the list: plain text, 3 fields at most (the full detail is in the drawer). */
export function detailsSummary(e: EvenementJournal): string {
  const d = isObject(e.details) ? e.details : {};
  const burst =
    typeof d["repeated"] === "number"
      ? t("admin:security_log.burst", { n: d["repeated"], seconds: String(d["window_s"] ?? "?") })
      : "";
  const short = (v: unknown): string => (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v));
  const fields = Object.entries(d)
    .filter(([k]) => !FIELDS_TECHNICAL.has(k))
    .slice(0, 3)
    .map(([k, v]) => `${k}=${short(v)}`)
    .join(" · ");
  return burst && fields ? `${burst} ${fields}` : burst || fields;
}

interface BannerCell {
  key: string;
  label: string;
  state: "ok" | "warn" | "down" | "off" | "unknown" | "info";
  icon: string;
  value: string;
  detail: string;
}

type CellState = BannerCell["state"];

const ICONS: Readonly<Record<CellState, string>> = {
  ok: "ph-check-circle",
  warn: "ph-warning",
  down: "ph-warning-octagon",
  off: "ph-minus-circle",
  unknown: "ph-question",
  info: "ph-snowflake",
};

const cell = (key: string, label: string, state: CellState, value: string, detail: string): BannerCell => ({
  key,
  label,
  state,
  icon: ICONS[state],
  value,
  detail,
});

/** Five banner cells: retention, hold, centralization, clock, disk. */
export function bannerCells(e: EtatJournal): BannerCell[] {
  const r = e.retention;
  const f = e.forwarding;
  const retentionLabel = t("admin:security_log.banner.retention.label");
  const retention = r.invalid
    ? cell(
        "conservation",
        retentionLabel,
        "down",
        t("admin:security_log.banner.retention.unreadable"),
        t("admin:security_log.banner.retention.suspended"),
      )
    : cell(
        "conservation",
        retentionLabel,
        r.out_of_bounds || r.from_witness ? "warn" : "ok",
        t("admin:security_log.banner.retention.days", {
          count: r.retention_days,
          n: formatNumber(r.retention_days),
        }),
        e.oldest
          ? t("admin:security_log.banner.retention.since", {
              day: formatServerDay(e.oldest),
              size: formatBytes(e.bytes),
            })
          : formatBytes(e.bytes),
      );
  const holdLabel = t("admin:security_log.banner.hold.label");
  const hold = r.hold
    ? cell("gel", holdLabel, "info", t("admin:security_log.banner.hold.active"), r.hold_reason)
    : cell(
        "gel",
        holdLabel,
        "off",
        t("admin:security_log.banner.hold.none"),
        t("admin:security_log.banner.hold.nightly"),
      );
  const active = f.agent !== null && f.active === true && f.rule !== null;
  const certificateAlert = f.certificates.some(
    (c) => !c.readable || (c.days_left !== null && c.days_left < 30),
  );
  const forwardingLabel = t("admin:security_log.banner.forwarding.label");
  const forwarding = !f.expected
    ? cell(
        "centralisation",
        forwardingLabel,
        "off",
        t("admin:security_log.banner.forwarding.not_expected"),
        t("admin:security_log.banner.forwarding.purge_unchecked"),
      )
    : active
      ? cell(
          "centralisation",
          forwardingLabel,
          certificateAlert ? "warn" : "ok",
          t("admin:security_log.banner.forwarding.agent_active", { agent: f.agent }),
          certificateAlert
            ? t("admin:security_log.banner.forwarding.check_certificate")
            : t("admin:security_log.banner.forwarding.sending"),
        )
      : cell(
          "centralisation",
          forwardingLabel,
          "down",
          t("admin:security_log.banner.forwarding.expected_missing"),
          f.agent
            ? t("admin:security_log.banner.forwarding.agent_stopped", { agent: f.agent })
            : t("admin:security_log.banner.forwarding.no_agent"),
        );
  const clockLabel = t("admin:security_log.banner.clock.label");
  const clock =
    e.clock_synchronized === true
      ? cell(
          "horloge",
          clockLabel,
          "ok",
          t("admin:security_log.banner.clock.synced"),
          t("admin:security_log.banner.clock.reliable"),
        )
      : e.clock_synchronized === false
        ? cell(
            "horloge",
            clockLabel,
            "warn",
            t("admin:security_log.banner.clock.not_synced"),
            t("admin:security_log.banner.clock.unreliable"),
          )
        : cell(
            "horloge",
            clockLabel,
            "unknown",
            t("admin:security_log.banner.clock.unknown"),
            t("admin:security_log.banner.clock.no_answer"),
          );
  const d = e.disk;
  const days = d?.days_left ?? null;
  const diskLabel = t("admin:security_log.banner.disk.label");
  const disk = !d
    ? cell(
        "disque",
        diskLabel,
        "unknown",
        t("admin:security_log.banner.disk.unknown"),
        t("admin:security_log.banner.disk.free_unread"),
      )
    : cell(
        "disque",
        diskLabel,
        days !== null && days < 7 ? "down" : days !== null && days < 30 ? "warn" : "ok",
        t("admin:security_log.banner.disk.free", { size: formatBytes(d.free_bytes) }),
        days !== null && days < 30
          ? t("admin:security_log.banner.disk.full_in", { count: days, n: formatNumber(days) })
          : e.daily_avg_bytes !== null
            ? t("admin:security_log.banner.disk.per_day", { size: formatBytes(e.daily_avg_bytes) })
            : t("admin:security_log.banner.disk.rate_unknown"),
      );
  return [retention, hold, forwarding, clock, disk];
}

/** Active writers (not stopped cleanly): text of the banner foot. */
export function writersSummary(e: EtatJournal): string {
  const active = e.writers.filter((w) => !w.stopped).length;
  const stopped = e.writers.length - active;
  return (
    t("admin:security_log.writers.active", { count: active, n: formatNumber(active) }) +
    (stopped ? t("admin:security_log.writers.stopped", { count: stopped, n: formatNumber(stopped) }) : "")
  );
}

interface VerificationAnomaly {
  type: string;
  text: string;
}

const place = (x: { file: string; line: number }): string =>
  t("admin:security_log.location", { file: x.file, line: x.line });
/** Where numbers are missing in the lines of a writer. */
const GAP_KIND_KEYS = {
  debut: "admin:security_log.gap_kind.start",
  milieu: "admin:security_log.gap_kind.middle",
  fin: "admin:security_log.gap_kind.end",
  ecrivain: "admin:security_log.gap_kind.writer",
} as const satisfies Record<string, TextKey>;

const shortBoot = (boot: string): string => (boot ? `${boot.slice(0, 8)}…` : "");
const lineCount = (n: number): string => t("admin:security_log.lines", { count: n, n: formatNumber(n) });

/** Anomalies of the result, one line each (the server bounds the lists to 100 per category). */
export function anomaliesOf(v: VerificationJournal): VerificationAnomaly[] {
  const out: VerificationAnomaly[] = [];
  for (const x of v.invalid_signatures)
    out.push({ type: t("admin:security_log.anomaly.invalid_signature"), text: place(x) });
  for (const x of v.gaps)
    out.push({
      type:
        x.kind === "fichiers"
          ? t("admin:security_log.anomaly.files_missing")
          : t("admin:security_log.anomaly.numbers_missing"),
      text:
        x.kind === "fichiers"
          ? place(x)
          : t("admin:security_log.gap_detail", {
              location: place(x),
              service: x.service,
              boot: shortBoot(x.boot),
              from: x.from,
              to: x.to,
              lines: lineCount(x.to - x.from + 1),
              kind: t(GAP_KIND_KEYS[x.kind]),
            }),
    });
  for (const x of v.unreadable)
    out.push({ type: t("admin:security_log.anomaly.unreadable"), text: place(x) });
  for (const x of v.out_of_order)
    out.push({ type: t("admin:security_log.anomaly.out_of_order"), text: place(x) });
  for (const x of v.unverified)
    out.push({ type: t("admin:security_log.anomaly.unverified"), text: place(x) });
  for (const x of v.inconsistent)
    out.push({ type: t("admin:security_log.anomaly.inconsistent"), text: place(x) });
  for (const x of v.misplaced) out.push({ type: t("admin:security_log.anomaly.misplaced"), text: place(x) });
  for (const x of v.duplicates) out.push({ type: t("admin:security_log.anomaly.duplicate"), text: place(x) });
  for (const x of v.uncertain_ends)
    out.push({
      type: t("admin:security_log.anomaly.uncertain_end"),
      text: t("admin:security_log.uncertain_end_detail", {
        service: x.service,
        boot: shortBoot(x.boot),
        time: localDateTime(x.last_ts),
        reason:
          x.reason === "silence_fin_periode"
            ? t("admin:security_log.reason.silence_end")
            : t("admin:security_log.reason.silence_before_next"),
      }),
    });
  return out;
}

/** Total outside the bounded lists: lines the server counted but did not list. */
function unlistedAnomalies(v: VerificationJournal, listed: number): number {
  const totals = v.totals;
  const total =
    totals.invalid_signatures +
    totals.unreadable +
    totals.gaps +
    totals.out_of_order +
    totals.unverified +
    totals.inconsistent +
    totals.misplaced +
    totals.late_v0 +
    totals.duplicates;
  return Math.max(0, total - listed);
}

/** Sentence of the verified period (UTC days). */
export function periodText(from: string, to: string): string {
  return from === to
    ? t("admin:security_log.period.single", { day: formatServerDay(from) })
    : t("admin:security_log.period.range", { from: formatServerDay(from), to: formatServerDay(to) });
}

/** A reason of the server, whose own sentence is for the command line. */
function serverReason(r: VerificationJournal["reasons"][number]): string {
  const time = r.last_ts === null ? "" : localDateTime(r.last_ts);
  const host = r.host || "?";
  if (r.kind === "fin_ancienne") return t("admin:security_log.unverified.old_end", { host, time });
  if (r.kind === "fin_incertaine")
    return t("admin:security_log.unverified.silent", { host, service: r.service || "?", time });
  return t("admin:security_log.unverified.open_start", {
    day: r.day === null ? "?" : formatServerDay(r.day),
  });
}

/** Why the status is "not verified": unsigned lines, unknown or missing key, then the server's reasons. */
export function unverifiedReasons(v: VerificationJournal): string[] {
  const reasons: string[] = [];
  if (!v.key_available) reasons.push(t("admin:security_log.unverified.key_missing"));
  if (v.unsigned > 0)
    reasons.push(
      t("admin:security_log.unverified.unsigned", { count: v.unsigned, n: formatNumber(v.unsigned) }),
    );
  if (v.unknown_key > 0)
    reasons.push(
      t("admin:security_log.unverified.unknown_key", {
        count: v.unknown_key,
        n: formatNumber(v.unknown_key),
      }),
    );
  return [...reasons, ...v.reasons.map(serverReason)];
}

const ANOMALIES_PER_CATEGORY = 20;
const ANOMALIES_TOTAL = 200;

/** Anomalies shown (20 per category, 200 in all) and the number of other lines in question, listed or not by the server. */
export function boundedAnomalies(v: VerificationJournal): { rows: VerificationAnomaly[]; others: number } {
  const all = anomaliesOf(v);
  const seen = new Map<string, number>();
  const lines: VerificationAnomaly[] = [];
  for (const a of all) {
    const n = seen.get(a.type) ?? 0;
    if (n >= ANOMALIES_PER_CATEGORY || lines.length >= ANOMALIES_TOTAL) continue;
    seen.set(a.type, n + 1);
    lines.push(a);
  }
  const uncertainEnd = t("admin:security_log.anomaly.uncertain_end");
  const listed = all.filter((a) => a.type !== uncertainEnd).length;
  return { rows: lines, others: all.length - lines.length + unlistedAnomalies(v, listed) };
}
