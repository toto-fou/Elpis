// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/logs.ts — console › Monitoring › Logs: server history, live stream open on the page only, persisted filters, automatic scrolling. */
import { decoderEvenementSysteme } from "@elpis/contracts";
import type { Ref } from "vue";

import type { EventSourceLike } from "../auth/system-sse";
import { isObject } from "../../utils/json-read";
import { objectSchema } from "./failure";
import type { BaseAdmin } from "./state";
import type { LogEntry } from "./types";
import { loadFailed, loadSucceeded } from "./load-tracking";
import { log } from "../../platform/log";
import { t } from "../../platform/i18n";
import { dateFormatter } from "./timestamps";

const FILTERS_KEY = "elpis_admin_log_filters";
const BUFFER_SIZE = 800;
const logTime = dateFormatter({
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const STREAM_URL = "/api/system-events?logs=1";
const RECONNECT_MIN_MS = 5000;
const RECONNECT_MAX_MS = 60000;

interface LogFilters {
  services: string[];
  levels: string[];
  categories: string[];
  query: string;
}

function initialFilters(): LogFilters {
  const empty: LogFilters = { services: [], levels: [], categories: [], query: "" };
  try {
    const brut: unknown = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? "null");
    if (!isObject(brut)) return empty;
    const listText = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
    return {
      services: listText(brut["services"]),
      levels: listText(brut["levels"]),
      categories: listText(brut["categories"]),
      query: typeof brut["query"] === "string" ? brut["query"] : "",
    };
  } catch (err) {
    log.warn("[admin-journaux] stored filters unreadable, defaults used", err);
    return empty;
  }
}

const text = (v: unknown, fallback: string): string =>
  typeof v === "string" ? v : v == null ? fallback : String(v);
const textList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** Row of the shared log formatted like the live stream (`logRecordToEvent` of the server); `null` if it stays out of the console. */
function logEntry(rec: Record<string, unknown>, id: string): LogEntry | null {
  if (rec["live"] === false) return null;
  const service = text(rec["service"], "?");
  const category = text(rec["category"], "?");
  const ts = typeof rec["ts"] === "number" ? rec["ts"] : undefined;
  const entry: LogEntry = {
    id,
    message: `[${service}/${category}] ${text(rec["message"], "")}`,
    level: text(rec["level"], "INFO"),
    service,
    category,
  };
  if (ts !== undefined) entry.ts = ts;
  return entry;
}

export function createLogs(b: BaseAdmin) {
  const { vue, ctx } = b;
  const { computed, ref, watch } = vue;
  const logFilters: Ref<LogFilters> = ref(initialFilters());
  /** Console buffer (the root's when it exists), 800 entries at most. */
  const liveLogs: Ref<LogEntry[]> = ctx.liveLogs ?? ref([]);
  const logAutoScroll = ref(true);
  const logsConsoleRef: Ref<HTMLElement | null> = ref(null);
  const logsLoading = ref(false);
  const logsLastUpdate: Ref<number | null> = ref(null);
  const logsFailure = ref(false);
  const streamOpen = ref(false);
  const streamUnavailable = ref(false);
  const availableServices: Ref<string[]> = ref([]);
  const availableLevels: Ref<string[]> = ref([]);
  const availableCategories: Ref<string[]> = ref([]);

  watch(
    logFilters,
    (v) => {
      try {
        localStorage.setItem(FILTERS_KEY, JSON.stringify(v));
      } catch (err) {
        log.debug("[admin-journaux] filters not stored", err);
      }
    },
    { deep: true },
  );

  /** Single choice per list (All = empty), tied to the persisted filters. */
  const singleFilter = (key: "levels" | "services" | "categories") =>
    computed<string>({
      get: () => logFilters.value[key][0] ?? "",
      set: (v) => (logFilters.value[key] = v ? [v] : []),
    });
  const levelFilter = singleFilter("levels");
  const serviceFilter = singleFilter("services");
  const categoryFilter = singleFilter("categories");

  /** Services, levels and categories chosen (empty = all). */
  const passesFilters = (l: LogEntry, f: typeof logFilters.value): boolean =>
    (!f.services.length || (!!l.service && f.services.includes(l.service))) &&
    (!f.levels.length || (!!l.level && f.levels.includes(l.level))) &&
    (!f.categories.length || (!!l.category && f.categories.includes(l.category)));

  /** Client-side filter on the buffer, without a round trip, so the live stream stays smooth. */
  const filteredLogs = computed<LogEntry[]>(() => {
    const f = logFilters.value;
    const q = (f.query || "").toLowerCase().trim();
    return liveLogs.value.filter(
      (l) => passesFilters(l, f) && (!q || (l.message || "").toLowerCase().includes(q)),
    );
  });

  /** Day, month and time with seconds, in the interface language (`07/11 20:41:05` in French). */
  function fmtLogTs(ts: number | null | undefined): string {
    return ts ? logTime(ts * 1000).replace(",", "") : "";
  }

  /** `base` completed with the entries not yet seen, sorted by date, 800 most recent; `null` if nothing new. */
  function merge(base: readonly LogEntry[], entries: readonly LogEntry[]): LogEntry[] | null {
    const seen = new Set(base.map((l) => `${l.ts}|${l.message}`));
    const unseen = entries.filter((l) => !seen.has(`${l.ts}|${l.message}`));
    if (!unseen.length) return null;
    return [...base, ...unseen].sort((a, c) => (a.ts || 0) - (c.ts || 0)).slice(-BUFFER_SIZE);
  }
  function add(entries: readonly LogEntry[]): void {
    const r = merge(liveLogs.value, entries);
    if (r) liveLogs.value = r;
  }

  /** The server result (already filtered) takes the place of the buffer; only the more recent live rows that pass the filters remain. */
  function replace(entries: readonly LogEntry[], startedAt: number): void {
    const limit = entries.reduce((m, l) => Math.max(m, l.ts || 0), 0) || startedAt;
    const f = logFilters.value;
    const recent = liveLogs.value.filter((l) => (l.ts || 0) > limit && passesFilters(l, f));
    liveLogs.value = merge(recent, entries) ?? recent;
  }

  let historySequence = 0;
  let catchUpSequence = 0;
  let reloadInFlight = false;
  /** Primes the console from the shared log, or catches up after a cut (`depuis`); the last request of each kind writes. */
  async function load(since: number | null): Promise<void> {
    const catchUp = since !== null;
    if (catchUp && reloadInFlight) return;
    const me = catchUp ? ++catchUpSequence : ++historySequence;
    if (!catchUp) catchUpSequence += 1;
    const current = (): boolean => me === (catchUp ? catchUpSequence : historySequence);
    const startedAt = Date.now() / 1000;
    if (!catchUp) {
      logsLoading.value = true;
      reloadInFlight = true;
    }
    try {
      const f = logFilters.value;
      const qs = new URLSearchParams({ limit: catchUp ? String(BUFFER_SIZE) : "300" });
      if (f.services.length) qs.set("services", f.services.join(","));
      if (f.levels.length) qs.set("levels", f.levels.join(","));
      if (f.categories.length) qs.set("categories", f.categories.join(","));
      if (since !== null) qs.set("since_ts", String(since));
      const r = await b.http.request("/api/admin/logs/recent?" + qs.toString(), {}, { schema: objectSchema });
      if (!current()) return;
      if (r.type !== "ok") {
        logsFailure.value = true;
        loadFailed(
          "loadRecentLogs",
          r.type === "network" ? t("admin:common.network_error") : t("admin:common.server_no_answer"),
          loadRecentLogs,
        );
        return;
      }
      const body = r.value;
      loadSucceeded("loadRecentLogs");
      availableServices.value = textList(body["available_services"]);
      availableLevels.value = textList(body["available_levels"]);
      availableCategories.value = textList(body["available_categories"]);
      const events = Array.isArray(body["events"]) ? body["events"] : [];
      const entries = events
        .map((rec, i) => (isObject(rec) ? logEntry(rec, `h-${i}-${String(rec["ts"])}`) : null))
        .filter((e): e is LogEntry => e !== null);
      logsFailure.value = false;
      logsLastUpdate.value = Date.now();
      // Full response: rows may have been missed in between, the buffer is replaced rather than merged.
      if (catchUp && events.length >= BUFFER_SIZE) void load(null);
      else if (catchUp) add(entries);
      else replace(entries, startedAt);
    } finally {
      if (!catchUp && current()) {
        logsLoading.value = false;
        reloadInFlight = false;
      }
    }
  }
  const loadRecentLogs = (): Promise<void> => load(null);

  // ── Live stream: open while the Logs page is displayed ─────────
  let wanted = false;
  let source: EventSourceLike | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let pending: LogEntry[] = [];
  let dump: ReturnType<typeof setTimeout> | null = null;
  let number = 0;
  let alreadyOpen = false;
  let refusedAttempts = 0;
  let confirmation: ReturnType<typeof setTimeout> | null = null;

  function clear(): void {
    dump = null;
    const batch = pending;
    pending = [];
    add(batch);
  }
  const visible = (): boolean => typeof document === "undefined" || !document.hidden;
  function closeSource(): void {
    if (source) source.close();
    source = null;
    streamOpen.value = false;
    if (confirmation) clearTimeout(confirmation);
    confirmation = null;
  }
  function scheduleOpen(delayMs: number): void {
    if (retry) clearTimeout(retry);
    retry = setTimeout(() => {
      retry = null;
      if (wanted && visible()) openStream();
    }, delayMs);
  }
  function receive(data: string): void {
    const d = decoderEvenementSysteme(data);
    if (d.statut !== "ok") return;
    const ev = d.evenement;
    if (ev.type === "worker_recycling") {
      closeSource();
      scheduleOpen(750);
      return;
    }
    if (ev.type === "log_unavailable") {
      closeSource();
      streamUnavailable.value = true;
      scheduleOpen(Math.min(RECONNECT_MIN_MS * 2 ** refusedAttempts, RECONNECT_MAX_MS));
      refusedAttempts += 1;
      return;
    }
    if (ev.type === "log_replaced") {
      closeSource();
      return;
    }
    if (ev.type !== "log") return;
    const ts = typeof ev.ts === "number" ? ev.ts : Date.now() / 1000;
    const entry: LogEntry = {
      id: `${ts}-${++number}`,
      ts,
      message: ev.message,
      level: text(ev.level, ""),
    };
    if (ev.category) entry.category = text(ev.category, "");
    if (ev.service) entry.service = text(ev.service, "");
    pending.push(entry);
    dump ??= setTimeout(clear, 200);
  }
  function openStream(): void {
    if (source) return;
    const create =
      ctx.createLogSource ??
      ((url: string) => new EventSource(url, { withCredentials: true }) as unknown as EventSourceLike);
    let s: EventSourceLike;
    try {
      s = create(STREAM_URL);
    } catch {
      scheduleOpen(3000);
      return;
    }
    source = s;
    s.onopen = () => {
      if (source !== s) return;
      streamOpen.value = true;
      const reconnection = alreadyOpen;
      alreadyOpen = true;
      confirmation = setTimeout(() => {
        confirmation = null;
        streamUnavailable.value = false;
        refusedAttempts = 0;
        if (reconnection) void load(liveLogs.value.at(-1)?.ts ?? null);
      }, 1500);
    };
    s.onerror = () => {
      if (source !== s) return;
      streamOpen.value = false;
      if (s.readyState === 2) {
        closeSource();
        scheduleOpen(3000);
      }
    };
    s.onmessage = (e) => {
      if (source === s) receive(typeof e.data === "string" ? e.data : "");
    };
  }

  /** Logs page displayed or left: the log stream exists only while it is viewed. */
  function followLog(yes: boolean): void {
    wanted = yes;
    if (yes) {
      if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibilityChange);
      if (visible()) openStream();
      return;
    }
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibilityChange);
    if (retry) clearTimeout(retry);
    retry = null;
    closeSource();
    streamUnavailable.value = false;
    refusedAttempts = 0;
    alreadyOpen = false;
  }

  /** Hidden tab: the stream is closed (it holds a subscriber slot and a connection); on return it reopens and catches up with the history. */
  function onVisibilityChange(): void {
    if (!wanted) return;
    if (!visible()) {
      if (retry) clearTimeout(retry);
      retry = null;
      closeSource();
      return;
    }
    refusedAttempts = 0;
    openStream();
  }

  // A change of level, service or category reloads the history filtered by the server.
  watch(
    () => [logFilters.value.services, logFilters.value.levels, logFilters.value.categories],
    () => {
      if (wanted) void loadRecentLogs();
    },
    { deep: true },
  );

  // Watches the buffer (reassigned once per batch) rather than the filter: scrolling happens only once the console is mounted.
  watch(
    () => liveLogs.value,
    () => {
      if (!logAutoScroll.value || !logsConsoleRef.value) return;
      void ctx.nextTick().then(() => {
        const el = logsConsoleRef.value;
        if (el) el.scrollTop = el.scrollHeight;
      });
    },
  );

  function release(): void {
    followLog(false);
    if (dump) clearTimeout(dump);
    dump = null;
    pending = [];
  }

  return {
    logFilters,
    logAutoScroll,
    logsConsoleRef,
    filteredLogs,
    logsLoading,
    logsLastUpdate,
    logsFailure,
    streamOpen,
    streamUnavailable,
    availableServices,
    availableLevels,
    availableCategories,
    levelFilter,
    serviceFilter,
    categoryFilter,
    loadRecentLogs,
    followLog,
    fmtLogTs,
    liveLogs,
    release,
  };
}
