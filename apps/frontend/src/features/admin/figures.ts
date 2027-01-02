// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/figures.ts — figures of the console: how a value is written, where a slot falls on the clock, the outline of a curve. */
import type { MetricsStep } from "@elpis/contracts";

import { formatDate, formatList, formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";

/** A value and its unit, written apart. */
export type Figure = readonly [value: string, unit: string];
export const NO_FIGURE: Figure = ["–", ""];
export const glued = ([value, unit]: Figure): string => (unit ? `${value}\u00a0${unit}` : value);

const digits = (v: number, decimals = 0): string => formatNumber(v, { maximumFractionDigits: decimals });
const sixtieths = (v: number): string => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;

export const whole = (v: number): Figure => [digits(v), ""];
export const decimal = (v: number): Figure => [digits(v, 1), ""];
export const percent = (v: number): Figure => [digits(v, v < 10 ? 1 : 0), "%"];
export function tokens(v: number): Figure {
  if (v < 1000) return whole(v);
  if (v < 999_500) return [digits(v / 1000, v < 1e5 ? 1 : 0), "k"];
  return [digits(v / 1e6, v < 1e8 ? 1 : 0), "M"];
}
export function seconds(v: number): Figure {
  if (v < 1) return [digits(v * 1000), "ms"];
  if (v < 100) return [digits(v, v < 10 ? 1 : 0), "s"];
  return v < 6000 ? [sixtieths(Math.round(v)), "min"] : [sixtieths(Math.round(v / 60)), "h"];
}
export const megabytes = (v: number): Figure =>
  v < 1000 ? [digits(v, v < 10 ? 1 : 0), t("admin:metrics.megabytes")] : gigabytes(v);
export const gigabytes = (v: number): Figure => [digits(v / 1024, 1), t("admin:metrics.gigabytes")];

/** A slot begins at a time of the console's clock: read and written as UTC, the browser adds no offset of its own. */
export const slotDate = (stamp: string): Date => new Date(stamp.length > 10 ? `${stamp}:00Z` : stamp);
const written =
  (options: Intl.DateTimeFormatOptions) =>
  (stamp: string): string =>
    formatDate(slotDate(stamp), { ...options, timeZone: "UTC" });
const DAY = { weekday: "short", day: "numeric", month: "numeric" } as const;
const CLOCK = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
const shortDay = written({ day: "numeric", month: "numeric" });
export const weekday = written({ weekday: "short" });
export const namedDay = written(DAY);
/** Days of the week from 1 (Monday), as a range when they follow each other. */
export function daysText(days: readonly number[]): string {
  // 1 January 2024 is a Monday.
  const names = days.map((day) => weekday(`2024-01-0${day}`));
  const range = days.length > 2 && days.every((day, i) => i === 0 || day === (days[i - 1] ?? 0) + 1);
  return range ? `${names[0] ?? ""} – ${names.at(-1) ?? ""}` : formatList(names);
}
const DAY_MS = 86_400_000;
/** The day `n` days before another, both as `2026-12-30`. */
export const dayBefore = (day: string, n: number): string =>
  new Date(slotDate(day).getTime() - n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number =>
  Math.round((slotDate(to).getTime() - slotDate(from).getTime()) / DAY_MS);
const hourOf = (stamp: string): string => t("admin:metrics.hour", { hour: Number(stamp.slice(11, 13)) });

/** How long something has lasted since `at` (seconds), in its largest unit. */
export function elapsed(at: number): string {
  const s = Math.max(0, Date.now() / 1000 - at);
  const written = (size: number, unit: string, unitDisplay: "short" | "long" = "short"): string =>
    formatNumber(Math.floor(s / size), { style: "unit", unit, unitDisplay });
  if (s < 60) return written(1, "second");
  if (s < 3600) return written(60, "minute");
  return s < 172_800 ? written(3600, "hour") : written(86_400, "day", "long");
}

const FAR_S = 300 * 86_400;
/** A moment by the clock of the console, else by that of the browser: its hour alone when it falls on `day` (any second of it), with its year long before it. */
export function momentText(at: number, timeZone: string | undefined, day?: number): string {
  const dayOf = (ts: number): string => formatDate(ts * 1000, { dateStyle: "short", timeZone });
  const date = day !== undefined && dayOf(day) === dayOf(at) ? {} : DAY;
  const year = day !== undefined && day - at > FAR_S ? ({ year: "numeric" } as const) : {};
  return formatDate(at * 1000, { ...date, ...year, ...CLOCK, timeZone });
}

/** The axis that the curves of a page share. */
export interface Timeline {
  readonly count: number;
  /** Slots begun: nothing is drawn after them. */
  readonly elapsed: number;
  /** Vertical rules of a curve. */
  readonly divisions: number;
  readonly title: string;
  /** Names on the axis, `at` a share of it. */
  readonly ticks: readonly { readonly text: string; readonly at: number }[];
  readonly align: "edges" | "centred" | "starts";
  name(slot: number): string;
  /** Title of a slot on its own. */
  full(slot: number): string;
}

export type MetricsView = "live" | "day" | "week" | "month" | "dates";

/** Days from which only some are named on the axis. */
const FEW_DAYS = 10;
const NAMES = 6;
/** The names of the slots of a period, and that of the period: `short` for an axis of time. */
export function slotNames(
  { days, ago, step }: { readonly days: number; readonly ago: number; readonly step: MetricsStep },
  slots: readonly string[],
) {
  const at = (slot: number): string => slots[slot] ?? "";
  const [first = "", last = ""] = [slots[0]?.slice(0, 10), slots.at(-1)?.slice(0, 10)];
  // Only the first week is cut to the period.
  const end = step === "week" ? dayBefore(last, -6) : last;
  const near = [t("admin:metrics.today"), t("admin:metrics.yesterday")][ago];
  if (days === 1) {
    const title = near ?? namedDay(first);
    const name = (slot: number): string => hourOf(at(slot));
    return { title, name, short: name, full: (slot: number): string => `${title}, ${name(slot)}` };
  }
  const title = `${shortDay(first)} – ${shortDay(end)}`;
  if (step === "hour") {
    const name = (slot: number): string => `${namedDay(at(slot))}, ${hourOf(at(slot))}`;
    return { title, name, short: (slot: number) => namedDay(at(slot)), full: name };
  }
  if (step === "week") {
    const name = (slot: number): string => {
      const next = at(slot + 1);
      return `${shortDay(at(slot))} – ${shortDay(next ? dayBefore(next, 1) : end)}`;
    };
    return { title, name, short: (slot: number) => shortDay(at(slot)), full: name };
  }
  const name = (slot: number): string => namedDay(at(slot));
  return { title, name, short: days <= FEW_DAYS ? name : (slot: number) => shortDay(at(slot)), full: name };
}

/** The axis of a period from the slots the server measured. */
export function timelineOf(
  span: { readonly days: number; readonly ago: number; readonly step: MetricsStep },
  { slots, elapsed }: { readonly slots: readonly string[]; readonly elapsed: number },
): Timeline {
  const count = slots.length;
  const { title, name, short, full } = slotNames(span, slots);
  const axis = { count, elapsed, title, name, full };
  if (span.days === 1) {
    const ticks = [0, 6, 12, 18, 24].map((hour) => ({
      text: t("admin:metrics.hour", { hour }),
      at: hour / 24,
    }));
    return { ...axis, divisions: 4, ticks, align: "edges" };
  }
  const size = span.step === "hour" ? 24 : 1;
  const divisions = count / size;
  const centred = divisions <= FEW_DAYS;
  const every = centred ? size : Math.ceil(divisions / NAMES);
  const ticks = slots.flatMap((_, i) =>
    i % every ? [] : [{ text: short(i), at: (i + (centred ? size / 2 : 0)) / count }],
  );
  return { ...axis, divisions: count / every, ticks, align: centred ? "centred" : "starts" };
}

/** Points the server keeps of the last minutes. */
export const LIVE_POINTS = 120;

/** A slot is `null` when nothing was measured in it. */
export type Slots = readonly (number | null)[];

export const highest = (slots: Slots): number => slots.reduce<number>((m, v) => Math.max(m, v ?? 0), 0);

/** Height in percent of the curve; a value that is there stays visible. */
export const heightOf = (v: number | null, max: number): number =>
  v && max > 0 ? Math.max(3, Math.min(100, (97 * v) / max)) : 0;

const y = (v: number | null, max: number): string => (100 - heightOf(v, max)).toFixed(1);

/** Outline of counts on a base of 100 by `slots.length`, one step a slot. */
export const stepsPath = (slots: Slots, max: number): string =>
  `M0,100${slots.map((v, i) => `V${y(v, max)}H${i + 1}`).join("")}V100Z`;

/** Stretches of a level, cut where nothing was measured. */
function stretches(slots: Slots, max: number): [x: number, y: string][][] {
  const found: [number, string][][] = [];
  slots.forEach((v, i) => {
    if (v === null) return;
    if (i === 0 || slots[i - 1] === null) found.push([]);
    found.at(-1)?.push([i + 0.5, y(v, max)]);
  });
  // A value alone is drawn over most of its slot.
  return found.map((points) => {
    const [[x, height] = [0, ""], ...others] = points;
    return others.length
      ? points
      : [
          [x - 0.35, height],
          [x + 0.35, height],
        ];
  });
}

/** Line of a level through the middle of its slots; `filled`: down to the base. */
export const linePath = (slots: Slots, max: number, filled = false): string =>
  stretches(slots, max)
    .map((points) => {
      const line = points.map(([x, height]) => `${x},${height}`).join("L");
      return filled ? `M${points[0]?.[0] ?? 0},100L${line}V100Z` : `M${line}`;
    })
    .join("");
