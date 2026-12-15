// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/security-log.ts — console › Logs › Security: state, filters, pages by cursor, detail drawer, export and integrity check of the signed log (admins only). */
import {
  schemaEtatJournal,
  schemaPageJournal,
  schemaVerificationJournal,
  type EtatJournal,
  type EvenementJournal,
  type PageJournal,
  type VerificationJournal,
} from "@elpis/contracts";
import type { Ref } from "vue";

import type { ApiResult } from "../../platform/http/result";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import type { BaseAdmin } from "./state";
import { writePeriod, readPeriod, validPeriod } from "./period";
import { loadFailed, loadSucceeded } from "./load-tracking";

/** Rows displayed per page (at most in the DOM) and follow-up requests per load. */
const ROWS_PER_PAGE = 50;
const PAGES_MAX = 8;
const EXPORT_MAX_DAYS = 366;
const PERIOD_MAX_DAYS = 1100;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** Categories with a single action prefix: the server filters by one prefix only. */
export const LOG_CATEGORIES: readonly { prefix: string; labelKey: TextKey }[] = [
  { prefix: "", labelKey: "admin:security_log.category.all" },
  { prefix: "auth.", labelKey: "admin:security_log.category.auth" },
  { prefix: "token.", labelKey: "admin:security_log.category.token" },
  { prefix: "oauth.", labelKey: "admin:security_log.category.oauth" },
  { prefix: "admin.", labelKey: "admin:security_log.category.admin" },
  { prefix: "admin.user.", labelKey: "admin:security_log.category.users" },
  { prefix: "admin.config.", labelKey: "admin:security_log.category.settings" },
  { prefix: "admin.audit.", labelKey: "admin:security_log.category.log_access" },
  { prefix: "audit.", labelKey: "admin:security_log.category.log" },
  { prefix: "llm.", labelKey: "admin:security_log.category.llm" },
  { prefix: "git.", labelKey: "admin:security_log.category.git" },
  { prefix: "code.exec.", labelKey: "admin:security_log.category.code" },
  { prefix: "user.sandbox.", labelKey: "admin:security_log.category.sandbox" },
  { prefix: "cli.", labelKey: "admin:security_log.category.cli" },
];

export const LOG_SERVICES: readonly string[] = ["main", "admin", "toolhost", "cli"];

interface LogFiltersUi {
  category: string;
  action: string;
  account: string;
  /** `""`, `success` or `failure`. */
  outcome: string;
  ip: string;
  service: string;
  text: string;
}

export const emptyFilters = (): LogFiltersUi => ({
  category: "",
  action: "",
  account: "",
  outcome: "",
  ip: "",
  service: "",
  text: "",
});

interface LogPeriod {
  range: "period" | "dates";
  hours: number;
  from: string;
  to: string;
}

/** Verification running, finished (server result) or refused (message). */
type VerificationState =
  | { status: "running" }
  | { status: "result"; result: VerificationJournal; from: string; to: string }
  | { status: "error"; message: string };

const utcDay = (t: number): string => new Date(t * 1000).toISOString().slice(0, 10);
const gapDays = (from: string, to: string): number => (Date.parse(to) - Date.parse(from)) / 86_400_000;
const validDay = (day: string): boolean =>
  DAY.test(day) &&
  !Number.isNaN(Date.parse(day)) &&
  new Date(Date.parse(day)).toISOString().slice(0, 10) === day;

/** UTC days (start, end) of the period, or the message about what is wrong in the dates typed. */
export function periodDays(
  p: LogPeriod,
  now: number,
  maxDays = PERIOD_MAX_DAYS,
): { from: string; to: string } | { error: string } {
  if (p.range === "period") return { from: utcDay(now - p.hours * 3600), to: utcDay(now) };
  if (!validDay(p.from) || !validDay(p.to)) return { error: t("admin:security_log.period_format") };
  if (p.from > p.to) return { error: t("admin:security_log.period_order") };
  if (gapDays(p.from, p.to) >= maxDays)
    return { error: t("admin:security_log.period_max", { days: maxDays }) };
  return { from: p.from, to: p.to };
}

/** Action sent to the server: the typed action wins over the category. */
export const effectiveAction = (f: LogFiltersUi): string => f.action.trim() || f.category;

interface SearchParameters {
  from: string;
  to: string;
  filters: LogFiltersUi;
  markers: boolean;
  limit?: number;
  cursor?: string | null;
  /** Export: no marker filter and no pagination. */
  export?: boolean;
}

/** Request parameters of the search (or of the export): filters applied on the server side. */
export function searchParams(o: SearchParameters): URLSearchParams {
  const qs = new URLSearchParams({ from: o.from, to: o.to });
  const f = o.filters;
  const action = effectiveAction(f);
  if (action) qs.set("action", action);
  if (f.account.trim()) qs.set("user", f.account.trim());
  if (f.outcome) qs.set("outcome", f.outcome);
  if (f.ip.trim()) qs.set("ip", f.ip.trim());
  if (f.service) qs.set("service", f.service);
  if (f.text.trim()) qs.set("q", f.text.trim());
  if (!o.export) {
    qs.set("limit", String(o.limit ?? ROWS_PER_PAGE));
    if (!o.markers) qs.set("exclude_markers", "1");
    if (o.cursor) qs.set("cursor", o.cursor);
  }
  return qs;
}

export function createSecurityLog(b: BaseAdmin) {
  const { vue, http, links, isAdmin } = b;
  const { ref } = vue;

  const range: Ref<"period" | "dates"> = ref("period");
  const hours = ref(readPeriod());
  const dateFrom = ref("");
  const dateTo = ref("");
  const filters: Ref<LogFiltersUi> = ref(emptyFilters());
  const markers = ref(false);

  const rows: Ref<EvenementJournal[]> = ref([]);
  const partial = ref(false);
  const unreadable = ref(0);
  const read = ref(0);
  /** Instant of the last row examined when reading stops before the end of the period. */
  const stopTs: Ref<number | null> = ref(null);
  /** Start cursors of the pages already browsed (the first starts without cursor) and continuation of the displayed page. */
  const pageCursors: Ref<(string | null)[]> = ref([null]);
  /** Rank (0 = first) of the first row of each browsed page: partial pages count only their rows. */
  const pageRanks: Ref<number[]> = ref([0]);
  const next: Ref<string | null> = ref(null);
  const pageNumber = ref(0);
  const loading = ref(false);
  const lastUpdate: Ref<number | null> = ref(null);
  const failure = ref(false);
  const dateError = ref("");

  const state: Ref<EtatJournal | null> = ref(null);
  const failureState = ref(false);

  const selection: Ref<EvenementJournal | null> = ref(null);
  const verification: Ref<VerificationState | null> = ref(null);
  const exportOpen = ref(false);
  const exportFormat: Ref<"jsonl" | "csv"> = ref("jsonl");
  const exportFrom = ref("");
  const exportTo = ref("");
  const exportError = ref("");

  let sequence = 0;
  let stateSequence = 0;

  const period = (): LogPeriod => ({
    range: range.value,
    hours: hours.value,
    from: dateFrom.value,
    to: dateTo.value,
  });
  const now = (): number => Date.now() / 1000;

  /** State of the log (banner): read only, a single request at a time writes. */
  async function loadLogState(): Promise<void> {
    if (!isAdmin()) return;
    const me = ++stateSequence;
    const r = await http.request("/api/admin/audit/status", {}, { schema: schemaEtatJournal });
    if (me !== stateSequence) return;
    failureState.value = r.type !== "ok";
    if (r.type === "ok") state.value = r.value;
  }

  /** Restarts the displayed page ("Retry" button). */
  function retry(): Promise<void> {
    return loadPage(pageCursors.value[pageNumber.value] ?? null);
  }

  /** Search request; a single new attempt after a 429 (Retry-After, 2 s at most) if the request is still the latest. */
  async function fetchPage(url: string, me: number): Promise<ApiResult<PageJournal>> {
    const init = { headers: { "X-Elpis-Console": "1" } };
    const r = await http.request(url, init, { schema: schemaPageJournal });
    if (r.type !== "rejected" || r.status !== 429 || me !== sequence) return r;
    const header = r.headers?.get("Retry-After") ?? null;
    const seconds = header === null || header === "" ? 1 : Number(header);
    const pending = Math.min(2000, Math.max(0, Number.isFinite(seconds) ? seconds * 1000 : 1000));
    await new Promise<void>((end) => setTimeout(end, pending));
    return me === sequence ? http.request(url, init, { schema: schemaPageJournal }) : r;
  }

  /** One display page: follows the cursor while the budget cuts the reading (8 requests), filters frozen, UTC days; only the last request writes; `target` adopted on success. */
  async function loadPage(
    startedAt: string | null,
    target?: { cursors: (string | null)[]; ranks: number[]; number: number; fresh?: boolean },
  ): Promise<void> {
    if (!isAdmin()) return;
    hours.value = readPeriod();
    const days = periodDays(period(), now());
    if ("error" in days) {
      sequence += 1;
      loading.value = false;
      next.value = null;
      dateError.value = days.error;
      return;
    }
    dateError.value = "";
    const me = ++sequence;
    loading.value = true;
    const pageFilters = { ...filters.value };
    const withMarkers = markers.value;
    const since = range.value === "period" ? now() - hours.value * 3600 : null;
    try {
      const received: EvenementJournal[] = [];
      let cursor = startedAt;
      let cut = false;
      let failed = false;
      let rest: string | null = null;
      let skipped = 0;
      let bytes = 0;
      let last: number | null = null;
      for (let n = 0; n < PAGES_MAX; n++) {
        const qs = searchParams({
          from: days.from,
          to: days.to,
          filters: pageFilters,
          markers: withMarkers,
          limit: ROWS_PER_PAGE - received.length,
          cursor,
        });
        const r = await fetchPage(`/api/admin/audit/events?${qs.toString()}`, me);
        if (me !== sequence) return;
        if (me !== sequence) return;
        if (r.type !== "ok") {
          failed = true;
          break;
        }
        const page = r.value;
        const inside = since === null ? page.events : page.events.filter((l) => (l.ts ?? 0) >= since);
        received.push(...inside);
        skipped += page.unreadable;
        bytes += page.scanned_bytes;
        last = page.last_ts;
        const finished =
          since !== null && (inside.length < page.events.length || (page.last_ts ?? Infinity) < since);
        rest = finished ? null : page.cursor;
        cut = page.budget_reached && rest !== null;
        if (!cut || received.length >= ROWS_PER_PAGE || rest === null) break;
        cursor = rest;
      }
      if (received.length > 0 || !failed) {
        rows.value = received;
        unreadable.value = skipped;
        read.value = bytes;
        next.value = rest;
        partial.value = (cut || failed) && received.length < ROWS_PER_PAGE;
        stopTs.value = partial.value ? last : null;
        if (target) {
          pageCursors.value = target.cursors;
          pageRanks.value = target.ranks;
          pageNumber.value = target.number;
        }
      } else if (target?.fresh) {
        rows.value = [];
        unreadable.value = 0;
        read.value = 0;
        next.value = null;
        partial.value = false;
        stopTs.value = null;
        pageCursors.value = target.cursors;
        pageRanks.value = target.ranks;
        pageNumber.value = target.number;
      }
      failure.value = failed;
      if (failed) loadFailed("loadSecurityLog", t("admin:common.server_no_answer"), retry);
      else {
        loadSucceeded("loadSecurityLog");
        lastUpdate.value = Date.now();
      }
    } catch {
      if (me === sequence) {
        failure.value = true;
        loadFailed("loadSecurityLog", t("admin:common.network_error"), retry);
      }
    } finally {
      if (me === sequence) loading.value = false;
    }
  }

  /** Loader of the tab: status banner and first page. */
  async function loadSecurityLog(): Promise<void> {
    if (!isAdmin()) return;
    await Promise.all([
      loadLogState(),
      loadPage(null, { cursors: [null], ranks: [0], number: 0, fresh: true }),
    ]);
  }
  function refresh(): Promise<void> {
    return loadSecurityLog();
  }

  /** Filter or period change: back to the first page. */
  function apply(): Promise<void> {
    return loadPage(null, { cursors: [null], ranks: [0], number: 0, fresh: true });
  }
  function securityChoosePeriod(h: number): Promise<void> {
    range.value = "period";
    hours.value = validPeriod(h);
    writePeriod(hours.value);
    return apply();
  }
  function securityChooseDates(): Promise<void> {
    if (range.value !== "dates") {
      range.value = "dates";
      if (!dateFrom.value || !dateTo.value) {
        dateTo.value = utcDay(now());
        dateFrom.value = utcDay(now() - 13 * 86_400);
      }
    }
    return apply();
  }
  function securityFilter(): Promise<void> {
    return apply();
  }
  /** Category chosen: it replaces the typed action. */
  function securityChooseCategory(prefix: string): Promise<void> {
    filters.value.category = prefix;
    filters.value.action = "";
    return apply();
  }
  /** Action typed: it replaces the category. */
  function securityEnterAction(value: string): Promise<void> {
    filters.value.action = value;
    if (value.trim()) filters.value.category = "";
    return apply();
  }
  function securityChooseResult(value: string): Promise<void> {
    filters.value.outcome = value;
    return apply();
  }
  function securityToggleMarkers(show: boolean): Promise<void> {
    markers.value = show;
    return apply();
  }
  function securityClear(): Promise<void> {
    Object.assign(filters.value, emptyFilters());
    return apply();
  }
  /** Filter added from the drawer (account, IP or action of the open row). */
  function securityFilterOn(key: "account" | "ip" | "action", value: string): Promise<void> {
    selection.value = null;
    if (key === "action") return securityEnterAction(value);
    filters.value[key] = value;
    return apply();
  }
  function securityOlder(): Promise<void> {
    if (next.value === null || loading.value) return Promise.resolve();
    const nextPage = pageNumber.value + 1;
    const cursors = [...pageCursors.value.slice(0, nextPage), next.value];
    const ranks = [
      ...pageRanks.value.slice(0, nextPage),
      (pageRanks.value[pageNumber.value] ?? 0) + rows.value.length,
    ];
    return loadPage(next.value, { cursors, ranks, number: nextPage });
  }
  function securityNewer(): Promise<void> {
    if (pageNumber.value === 0 || loading.value) return Promise.resolve();
    const number = pageNumber.value - 1;
    return loadPage(pageCursors.value[number] ?? null, {
      cursors: pageCursors.value,
      ranks: pageRanks.value,
      number,
    });
  }
  /** "Retry": the displayed page, not the first. */
  function securityRetry(): Promise<void> {
    return retry();
  }

  function openEvent(row: EvenementJournal): void {
    selection.value = row;
  }
  function closeEvent(): void {
    selection.value = null;
  }
  /** Neighbouring row in the displayed list (+1 older, -1 more recent). */
  function adjacentEvent(direction: 1 | -1): void {
    const i = rows.value.findIndex((l) => l.ref === selection.value?.ref);
    const adjacent = i < 0 ? undefined : rows.value[i + direction];
    if (adjacent) selection.value = adjacent;
  }

  /** Check of the displayed period: one at a time on the server side (429), result according to the four statuses. */
  async function checkIntegrity(): Promise<void> {
    if (!isAdmin() || verification.value?.status === "running") return;
    const days = periodDays(period(), now());
    if ("error" in days) {
      verification.value = { status: "error", message: days.error };
      return;
    }
    verification.value = { status: "running" };
    const r = await http.request(
      "/api/admin/audit/verify",
      { method: "POST" },
      { json: { from: days.from, to: days.to }, schema: schemaVerificationJournal },
    );
    if (r.type === "ok") verification.value = { status: "result", result: r.value, ...days };
    else if (r.type === "network")
      verification.value = { status: "error", message: t("admin:security_log.verify_network") };
    else if (r.type === "rejected" && r.status === 429)
      verification.value = {
        status: "error",
        message: t("admin:security_log.verify_busy"),
      };
    else {
      const message = failureMessage(r, t("admin:security_log.verify_failed"), {
        detail: true,
      });
      if (message !== null) verification.value = { status: "error", message };
      else verification.value = null;
    }
  }
  function closeVerification(): void {
    if (verification.value?.status !== "running") verification.value = null;
  }

  /** Export form: period of the list (UTC days) taken over as the starting value. */
  function openExport(): void {
    const days = periodDays(period(), now(), 100_000);
    const base = "error" in days ? { from: utcDay(now() - 6 * 86_400), to: utcDay(now()) } : days;
    exportFrom.value = base.from;
    exportTo.value = base.to;
    exportError.value = "";
    exportOpen.value = true;
  }
  function closeExport(): void {
    exportOpen.value = false;
  }
  /** Export as POST through the transfer modal: same filters as the list, write markers always included. */
  async function startExport(): Promise<void> {
    if (!isAdmin()) return;
    const days = periodDays(
      { range: "dates", hours: hours.value, from: exportFrom.value, to: exportTo.value },
      now(),
      EXPORT_MAX_DAYS,
    );
    if ("error" in days) {
      exportError.value = days.error;
      return;
    }
    exportError.value = "";
    exportOpen.value = false;
    const qs = searchParams({
      from: days.from,
      to: days.to,
      filters: filters.value,
      markers: true,
      export: true,
    });
    qs.set("format", exportFormat.value);
    await links.downloadWithModal(
      `/api/admin/audit/export?${qs.toString()}`,
      t("admin:security_log.export.modal_title"),
      `elpis-audit_${days.from}_${days.to}.${exportFormat.value}`,
      t("admin:security_log.export.reading"),
      {
        method: "POST",
        errors: {
          429: t("admin:security_log.export.busy"),
          503: t("admin:security_log.export.refused"),
        },
      },
    );
  }

  return {
    securityRange: range,
    securityHours: hours,
    securityFrom: dateFrom,
    securityTo: dateTo,
    securityFilters: filters,
    securityMarkers: markers,
    securityRows: rows,
    securityPartial: partial,
    securityUnreadable: unreadable,
    securityRead: read,
    securityStopTs: stopTs,
    securityNext: next,
    securityPageNumber: pageNumber,
    securityPageRanks: pageRanks,
    securityLoading: loading,
    securityLastUpdate: lastUpdate,
    securityFailure: failure,
    securityDatesError: dateError,
    securityState: state,
    securityStateFailure: failureState,
    securitySelection: selection,
    securityVerification: verification,
    securityExportOpen: exportOpen,
    securityExportFormat: exportFormat,
    securityExportFrom: exportFrom,
    securityExportTo: exportTo,
    securityExportError: exportError,
    loadSecurityLog,
    loadLogState,
    securityRefresh: refresh,
    securityChoosePeriod,
    securityChooseDates,
    securityFilter,
    securityChooseCategory,
    securityEnterAction,
    securityChooseResult,
    securityToggleMarkers,
    securityClear,
    securityFilterOn,
    securityOlder,
    securityNewer,
    securityRetry,
    openEvent,
    closeEvent,
    adjacentEvent,
    checkIntegrity,
    closeVerification,
    openExport,
    closeExport,
    startExport,
  };
}
