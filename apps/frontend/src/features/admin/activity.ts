// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/activity.ts — console › Activity: the period, its slot and the filters that Metrics, Runs and Tool calls share, and how the page on screen is kept up to date. */
import { METRICS_DAYS, METRICS_DIMENSIONS, metricsSeriesSchema, metricsSplitSchema } from "@elpis/contracts";
import type {
  MetricsDimension,
  MetricsMeasure,
  MetricsSeries,
  MetricsSplit,
  MetricsStep,
} from "@elpis/contracts";
import { computed, proxyRefs, reactive, ref, shallowReactive, shallowRef, watch } from "vue";
import type { InjectionKey, Ref } from "vue";

import { readLocal, writeLocal } from "../../platform/browser-storage";
import type { HttpClient } from "../../platform/http/client";
import { t } from "../../platform/i18n";
import { foldText } from "../../utils/pure-utils";
import { dayBefore, daysBetween, momentText, timelineOf } from "./figures";
import type { MetricsView, Timeline } from "./figures";
import { loadFailed, loadSucceeded } from "./load-tracking";

const VIEW_KEY = "elpis_metrics_view";
/** The periods offered: the last minutes, the last days, two dates. */
export const VIEWS: readonly MetricsView[] = ["live", "day", "week", "month", "dates"];
const DAYS = { day: 1, week: 7, month: 30 } as const;
type LastDays = keyof typeof DAYS;
const DATES_FIRST = 14;
const TICK_MS = 5000;
/** Time between two readings of a period that is not over; the live view follows every tick. */
export const REFRESH_S = 15;

/** What the rows of a page read of the axis above them: the slot under the pointer, else the one kept. */
export interface Axis {
  readonly timeline: Readonly<Ref<Timeline>>;
  readonly hovered: Readonly<Ref<number | null>>;
  readonly kept: Readonly<Ref<number | null>>;
  readonly at: Readonly<Ref<number | null>>;
}
export const AXIS: InjectionKey<Axis> = Symbol("elpis:axis");

export interface Kept {
  readonly value: string;
  readonly name: string;
}
/** What the figures are kept to, all at once. */
export type Filters = Readonly<Partial<Record<MetricsDimension, Kept>>>;

/** What the figures of a page are read for: `days` of them, the last one `ago` days before today. */
export interface Span {
  readonly days: number;
  readonly ago: number;
  readonly step: MetricsStep;
  readonly filters: Filters;
}
export const TODAY: Span = { days: 1, ago: 0, step: "hour", filters: {} };

/** Lengths a slot can have, the usual one first. */
export const stepsOf = (days: number): readonly MetricsStep[] =>
  days === 1 ? ["hour"] : days <= 7 ? ["day", "hour"] : ["day", "week"];

type Query = Readonly<Record<string, string | number | null | undefined>>;

/** Address of a request about a period, kept to its filters. */
export function spanAddress(path: string, { days, ago, step, filters }: Span, more: Query = {}): string {
  const query = new URLSearchParams({ days: String(days), ago: String(ago), step });
  for (const by of METRICS_DIMENSIONS) {
    const kept = filters[by];
    if (kept) query.set(by, kept.value);
  }
  for (const [name, value] of Object.entries(more))
    if (value !== null && value !== undefined && value !== "") query.set(name, String(value));
  return `${path}?${query}`;
}

/** What was read for a page, at once so that its title and every figure agree. */
export interface PeriodRead {
  readonly span: Span;
  readonly slot: number | null;
  readonly series: MetricsSeries;
}

const TYPED_MS = 300;
/** A search typed by hand, once it has stopped changing. */
export function settled(text: Readonly<Ref<string>>): Ref<string> {
  const value = ref(text.value.trim());
  watch(text, (now, _before, onCleanup) => {
    const timer = setTimeout(() => (value.value = now.trim()), TYPED_MS);
    onCleanup(() => clearTimeout(timer));
  });
  return value;
}
/** Whether a name holds what is searched, from three letters on and whatever the accents. */
export const holds =
  (search: string) =>
  (name: string): boolean =>
    search.length > 2 && foldText(name).includes(foldText(search));

/** What a page shows: the last answer asked for wins, the former one stays until it comes. */
export function createFeed<T>(loader: string, read: () => Promise<T | null>) {
  const data = shallowRef<T | null>(null);
  const loading = ref(false);
  const readAt = ref<number | null>(null);
  let asked = 0;
  async function load(): Promise<void> {
    const mine = ++asked;
    loading.value = true;
    // Asked for twice at once, it is read once.
    await Promise.resolve();
    if (mine !== asked) return;
    const answer = await read();
    if (mine !== asked) return;
    loading.value = false;
    if (answer === null) return loadFailed(loader, t("admin:common.server_no_answer"), load);
    data.value = answer;
    readAt.value = Date.now();
    loadSucceeded(loader);
  }
  return { data, loading, readAt, load };
}
export type Feed = Pick<ReturnType<typeof createFeed>, "loading" | "readAt" | "load">;
/** What a page shows: the period chosen, that or the last minutes, always the current day. */
export type Shown = "period" | "live" | "today";

/** What unfolds under the rows of a list. A row opens once its content is read, and so glides open; a text stands for one that could not be. */
export function createFolds<T>(read: (id: string) => Promise<T | null>) {
  const asked = reactive(new Set<string>());
  const contents = shallowReactive(new Map<string, T | string>());
  const turns = new Map<string, object>();
  /** Reads what a row holds, the last reading asked for winning; false when the server did not answer. */
  async function load(id: string): Promise<boolean> {
    const turn = {};
    turns.set(id, turn);
    const content = await read(id);
    if (turns.get(id) === turn && (content !== null || !contents.has(id)))
      contents.set(id, content ?? t("admin:common.server_no_answer"));
    return content !== null;
  }
  function open(id: string): void {
    contents.delete(id);
    asked.add(id);
    void load(id);
  }
  return {
    asked,
    contents,
    load,
    open,
    toggle: (id: string): void => void (asked.delete(id) || open(id)),
    isOpen: (id: string): boolean => asked.has(id) && contents.has(id),
  };
}

const lengthOf = (view: MetricsView): number => DAYS[view as LastDays] ?? DAYS.week;

export function createActivity(http: HttpClient) {
  const view = ref<MetricsView>(VIEWS.find((v) => v !== "dates" && v === readLocal(VIEW_KEY)) ?? "week");
  const range = shallowRef<Pick<Span, "days" | "ago">>({ days: lengthOf(view.value), ago: 0 });
  /** Length of the slots asked for, kept while the period has it. */
  const step = ref<MetricsStep | null>(null);
  /** Slot kept by a click: an hour of the day on screen. */
  const slot = ref<number | null>(null);
  const filters = shallowRef<Filters>({});
  /** Today by the clock of the console, once it has said so. */
  const today = ref("");
  const span = computed<Span>(() => {
    const steps = stepsOf(range.value.days);
    const wanted = steps.find((one) => one === step.value) ?? steps[0] ?? "day";
    return { ...range.value, step: wanted, filters: filters.value };
  });

  /** Shows some days, as one of the usual periods when they are one. */
  function open(days: number, ago: number, as?: MetricsView): void {
    const usual = days === 1 ? "day" : "dates";
    view.value = as ?? usual;
    range.value = { days: Math.min(days, METRICS_DAYS), ago: Math.max(0, ago) };
    slot.value = null;
  }
  function show(next: MetricsView): void {
    if (next === "dates") return open(Math.max(range.value.days, DATES_FIRST), range.value.ago, next);
    step.value = null;
    open(lengthOf(next), 0, next);
    writeLocal(VIEW_KEY, next);
  }
  /** Moves by whole periods, back when positive. */
  const move = (by: number): void =>
    open(range.value.days, range.value.ago + by * range.value.days, view.value);
  /** Shows the days between two dates, in either order. */
  function between(from: string, to: string): void {
    const agos = [from, to].map((day) => Math.max(0, daysBetween(day, today.value)));
    const [last, first] = [Math.min(...agos), Math.max(...agos)];
    open(first - last + 1, last, "dates");
  }
  /** Days before today of the first and the last day of a slot. */
  function daysOf(at: number): { first: number; last: number } {
    const { days, ago, step: length } = span.value;
    if (length === "hour") {
      const day = ago + days - 1 - Math.floor(at / 24);
      return { first: day, last: day };
    }
    const size = length === "day" ? 1 : 7;
    const last = ago + (Math.ceil(days / size) - 1 - at) * size;
    return { first: Math.min(last + size - 1, ago + days - 1), last };
  }
  /** Shows the days that some slots cover. */
  function zoom(from: number, to = from): void {
    const { first } = daysOf(Math.min(from, to));
    const { last } = daysOf(Math.max(from, to));
    open(first - last + 1, last);
  }
  /** Keeps an hour of the day on screen, or opens the day it belongs to. */
  function keepHour(at: number): void {
    if (range.value.days > 1) zoom(at);
    slot.value = at % 24;
  }
  /** A click on a slot: an hour is kept or released, days are opened. */
  function pick(at: number): void {
    if (span.value.step !== "hour") zoom(at);
    else if (range.value.days === 1 && slot.value === at) slot.value = null;
    else keepHour(at);
  }
  /** Keeps the figures to an account, an origin, a model or a tool; `null`, or chosen again, lets go. */
  function keep(by: MetricsDimension, next: Kept | null): void {
    const { [by]: before, ...others } = filters.value;
    filters.value = next && before?.value !== next.value ? { ...others, [by]: next } : others;
  }
  const isFiltered = computed(() => Object.keys(filters.value).length > 0);
  /** Lets go of the slot, then of the filters. */
  function release(): void {
    if (slot.value !== null) slot.value = null;
    else filters.value = {};
  }

  // ── The page on screen ──────────────────────────────────────────────────────
  const feed = shallowRef<Feed | null>(null);
  let shows: Shown = "period";
  let timer: ReturnType<typeof setInterval> | undefined;
  function refreshIfDue(): void {
    const on = feed.value;
    const live = shows === "live" && view.value === "live";
    const over = shows !== "today" && !live && span.value.ago > 0;
    if (!on || document.hidden || on.loading.value || over) return;
    // The day of a service is drawn hour by hour.
    const every = live ? TICK_MS : shows === "today" ? 60_000 : REFRESH_S * 1000;
    // A timer may ring a little early.
    if (Date.now() - (on.readAt.value ?? 0) > every - TICK_MS / 2) void on.load();
  }
  /** The feed of the page on screen, read again while its period runs; `null` once it is left. */
  function follow(next: Feed | null, what: Shown = "period"): void {
    clearInterval(timer);
    feed.value = next;
    shows = what;
    if (next) timer = setInterval(refreshIfDue, TICK_MS);
  }
  watch([view, span, slot], () => void feed.value?.load());

  // ── Figures ─────────────────────────────────────────────────────────────────
  async function readSeries(
    of: Span,
    measures: readonly MetricsMeasure[],
    more: Query = {},
  ): Promise<MetricsSeries | null> {
    const address = spanAddress("/api/admin/metrics/series", of, { ...more, measures: measures.join() });
    const r = await http.get(address, metricsSeriesSchema);
    if (r.type !== "ok") return null;
    const [first] = r.value.slots;
    if (first) today.value = dayBefore(first.slice(0, 10), 1 - of.days - of.ago);
    return r.value;
  }
  async function readSplit(
    of: Span,
    split: MetricsDimension,
    measures: readonly MetricsMeasure[],
    more: Query = {},
  ): Promise<MetricsSplit | null> {
    const query = { ...more, split, measures: measures.join() };
    const r = await http.get(spanAddress("/api/admin/metrics/split", of, query), metricsSplitSchema);
    return r.type === "ok" ? r.value : null;
  }

  /** The axis of a page from what was last read for it. */
  function boardOf(read: Readonly<Ref<PeriodRead | null>>) {
    const timeline = computed(() => {
      const of = read.value;
      return of && timelineOf(of.span, of.series);
    });
    /** What is on screen was read for another period or another filter. */
    const stale = computed(() => read.value?.span !== span.value);
    const board = computed(() => {
      const [of, axis] = [read.value?.series, timeline.value];
      return of && axis
        ? {
            timeline: axis,
            kept: stale.value ? null : slot.value,
            // Nothing was measured before the first moment of the oldest period.
            moves: { before: of.since !== null && of.start > of.since, after: span.value.ago > 0 },
            pickable: !stale.value,
            class: { "is-stale": stale.value },
          }
        : null;
    });
    return {
      board,
      timeline,
      stale,
      /** What depends on the slot is not that of the one kept yet. */
      behind: computed(() => stale.value || read.value?.slot !== slot.value),
      /** When something happened, by the clock of the console; its hour alone for what falls on the day on screen. */
      moment(at: number): string {
        const { span: of, series } = read.value ?? {};
        return momentText(at, series?.timezone, of?.days === 1 ? series?.start : undefined);
      },
    };
  }

  const activity = proxyRefs({
    view,
    span,
    step,
    slot,
    filters,
    isFiltered,
    today,
    loading: computed(() => feed.value?.loading.value ?? false),
    readAt: computed(() => feed.value?.readAt.value ?? null),
    show,
    move,
    between,
    zoom,
    keepHour,
    pick,
    keep,
    release,
    reload: () => void feed.value?.load(),
  });
  return { activity, follow, readSeries, readSplit, boardOf };
}
export type Activity = ReturnType<typeof createActivity>;
