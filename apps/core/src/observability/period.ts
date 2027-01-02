// SPDX-License-Identifier: MIT
/** apps/core/src/observability/period.ts — periods of the metrics on the clock of the console: some days by hour, by day or by week, read in stretches of a day at most. */
import { bestEffort, integerFromText } from "@elpis/common";
import { config } from "@elpis/config";
import type { MetricsStep } from "@elpis/contracts";

export const HOUR = 3600;
const DAY = 24 * HOUR;

/** Seconds the clock of the console is ahead of UTC at an instant. */
export type Clock = (ts: number) => number;

/** Time zone of the console: `metrics.timezone`, that of the server without it or when nobody knows it. */
export function consoleZone(name = config.METRICS_TIMEZONE.trim()): string {
  const zone = (timeZone?: string) => new Intl.DateTimeFormat("en", { timeZone }).resolvedOptions().timeZone;
  return (name && bestEffort("[metrics] read the time zone", () => zone(name))) || zone();
}

export function consoleClock(timeZone = consoleZone()): Clock {
  const written = new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "longOffset" });
  return (ts) => {
    const [, sign, hours, minutes] = /GMT([+-])(\d+):(\d+)/u.exec(written.format(ts * 1000)) ?? [];
    return sign ? Number(`${sign}1`) * (Number(hours) * HOUR + Number(minutes) * 60) : 0;
  };
}

/** Time read at once: a day at most, the clock never changing inside. */
interface Stretch {
  readonly from: number;
  readonly to: number;
  readonly offset: number;
}

/** Slots of the same length on the clock: an hour skipped by the clock stays empty, one it repeats counts both passes. */
export interface Period {
  readonly start: number;
  readonly end: number;
  /** Hours the clock counts from 1970 to the first slot; a first week may begin before the period. */
  readonly firstHour: number;
  readonly hoursPerSlot: number;
  readonly count: number;
  /** Slots begun. */
  readonly elapsed: number;
  readonly stretches: readonly Stretch[];
}

/** First instant at which the clock shows `wall`, or later when it skips it. */
function instantOf(wall: number, clock: Clock): number {
  const offsets = [clock(wall - DAY), clock(wall + DAY)];
  const early = wall - Math.max(...offsets);
  return early + clock(early) === wall ? early : wall - Math.min(...offsets);
}

/** First second with another offset than `from`, `to` having another one. */
function clockChange(from: number, to: number, clock: Clock): number {
  const offset = clock(from);
  let [before, after] = [from, to];
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (clock(middle) === offset) before = middle;
    else after = middle;
  }
  return after;
}

function stretchesOf(start: number, end: number, clock: Clock): Stretch[] {
  const stretches: Stretch[] = [];
  for (let from = start; from < end; from = stretches.at(-1)?.to ?? end) {
    const last = Math.min(from + DAY, end) - 1;
    const to = clock(last) === clock(from) ? last + 1 : clockChange(from, last, clock);
    stretches.push({ from, to, offset: clock(from) });
  }
  return stretches;
}

/** `count` slots from an hour of the clock, `skipped` hours of the first one being left out. */
function slots(
  firstHour: number,
  hoursPerSlot: number,
  count: number,
  { now, clock, skipped = 0 }: { now: number; clock: Clock; skipped?: number },
): Period {
  const start = instantOf((firstHour + skipped) * HOUR, clock);
  const end = instantOf((firstHour + hoursPerSlot * count) * HOUR, clock);
  const begun = Math.floor(((now + clock(now)) / HOUR - firstHour) / hoursPerSlot) + 1;
  const elapsed = Math.max(0, Math.min(count, begun));
  return { start, end, firstHour, hoursPerSlot, count, elapsed, stretches: stretchesOf(start, end, clock) };
}

const HOURS: Readonly<Record<MetricsStep, number>> = { hour: 1, day: 24, week: 7 * 24 };

/** What a period is asked by: `days` of them, the last one `ago` days before today. */
export interface Days {
  readonly days: number;
  readonly ago: number;
  readonly step: MetricsStep;
}

export function metricsPeriod(
  { days, ago, step }: Days,
  o: { readonly now?: number; readonly clock?: Clock } = {},
): Period {
  const now = o.now ?? Date.now() / 1000;
  const clock = o.clock ?? consoleClock();
  const tomorrow = Math.floor((now + clock(now)) / DAY) + 1;
  const hours = days * 24;
  const count = Math.ceil(hours / HOURS[step]);
  const skipped = count * HOURS[step] - hours;
  return slots((tomorrow - ago) * 24 - hours - skipped, HOURS[step], count, { now, clock, skipped });
}

/** One slot of a period, as a period. */
export function slotOf(p: Period, slot: number, o: { now?: number; clock?: Clock } = {}): Period {
  const first = p.firstHour + slot * p.hoursPerSlot;
  const clock = o.clock ?? consoleClock();
  const skipped = slot === 0 ? Math.max(0, Math.round((p.start + clock(p.start)) / HOUR) - first) : 0;
  return slots(first, p.hoursPerSlot, 1, { now: o.now ?? Date.now() / 1000, clock, skipped });
}

/** The hour in progress as it stood `days` earlier: it ends where the clock showed the same time. */
export function hourBefore(days: number, o: { now?: number; clock?: Clock } = {}): Period {
  const [now, clock] = [o.now ?? Date.now() / 1000, o.clock ?? consoleClock()];
  const wall = now + clock(now) - days * DAY;
  const hour = slots(Math.floor(wall / HOUR), 1, 1, { now, clock });
  const end = Math.max(hour.start + 1, instantOf(wall, clock));
  return { ...hour, end, stretches: stretchesOf(hour.start, end, clock) };
}

/** Start of each slot on the clock: `2026-12-30T14`, `2026-12-30` when a slot is a day or more. */
export function slotStamps(p: Period, clock = consoleClock()): string[] {
  const length = p.hoursPerSlot === 1 ? 13 : 10;
  const begins = (p.start + clock(p.start)) / HOUR;
  return Array.from({ length: p.count }, (_, i) =>
    new Date(Math.max(begins, p.firstHour + i * p.hoursPerSlot) * HOUR * 1000).toISOString().slice(0, length),
  );
}

/** Office hours: first and last hour, days from 1 (Monday) to 7; Monday to Friday when none is readable. */
export function businessHours(): { start: number; end: number; days: number[] } {
  const days = config.METRICS_BUSINESS_DAYS.split(",")
    .map((day) => integerFromText(day.trim(), { trim: false, sign: "none", unbounded: true }) ?? 0)
    .filter((day) => day >= 1 && day <= 7);
  return {
    start: config.METRICS_BUSINESS_START,
    end: config.METRICS_BUSINESS_END,
    days: days.length ? days : [1, 2, 3, 4, 5],
  };
}
