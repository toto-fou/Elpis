// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/schedule.ts — visual schedule builder: state ⇄ 5-field cron expression, readable summary. */
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";

type Frequency = "none" | "minutes" | "hourly" | "daily" | "weekly" | "monthly" | "custom";

export interface Schedule {
  freq: Frequency;
  everyMinutes: number;
  atMinute: number;
  time: string;
  weekdays: number[];
  dayOfMonth: number;
  custom: string;
}

/** Monday = 1 … Sunday = 7, like the server's scheduler. */
export const WEEKDAY_CHIPS: ReadonlyArray<{ day: number; label: TextKey }> = [
  { day: 1, label: "routines:weekday.short.mon" },
  { day: 2, label: "routines:weekday.short.tue" },
  { day: 3, label: "routines:weekday.short.wed" },
  { day: 4, label: "routines:weekday.short.thu" },
  { day: 5, label: "routines:weekday.short.fri" },
  { day: 6, label: "routines:weekday.short.sat" },
  { day: 7, label: "routines:weekday.short.sun" },
];

const WEEKDAY_NAMES: Readonly<Record<number, TextKey>> = {
  1: "routines:weekday.long.mon",
  2: "routines:weekday.long.tue",
  3: "routines:weekday.long.wed",
  4: "routines:weekday.long.thu",
  5: "routines:weekday.long.fri",
  6: "routines:weekday.long.sat",
  7: "routines:weekday.long.sun",
};

export function defaultSchedule(): Schedule {
  return {
    freq: "daily",
    everyMinutes: 30,
    atMinute: 0,
    time: "09:00",
    weekdays: [1],
    dayOfMonth: 1,
    custom: "0 9 * * *",
  };
}

function parseTime(value: string | undefined): [number, number] {
  const p = String(value || "09:00").split(":");
  let h = parseInt(p[0] ?? "", 10);
  let m = parseInt(p[1] ?? "", 10);
  if (isNaN(h) || h < 0 || h > 23) h = 9;
  if (isNaN(m) || m < 0 || m > 59) m = 0;
  return [h, m];
}

const twoDigits = (n: number): string => String(n).padStart(2, "0");

/** Clamps a typed integer (string or number); unreadable value: `fallback`. */
export function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  let n = parseInt(String(v), 10);
  if (isNaN(n)) n = fallback;
  return Math.min(max, Math.max(min, n));
}

/** Cron expression of the state; empty: no schedule (manual or webhook). */
export function cronFromSchedule(s: Schedule): string {
  const [h, m] = parseTime(s.time);
  switch (s.freq) {
    case "none":
      return "";
    case "minutes":
      return `*/${clampInt(s.everyMinutes, 1, 59, 1)} * * * *`;
    case "hourly":
      return `${clampInt(s.atMinute, 0, 59, 0)} * * * *`;
    case "daily":
      return `${m} ${h} * * *`;
    case "weekly": {
      const days = s.weekdays.length
        ? s.weekdays
            .slice()
            .sort((a, b) => a - b)
            .join(",")
        : "1";
      return `${m} ${h} * * ${days}`;
    }
    case "monthly":
      return `${m} ${h} ${clampInt(s.dayOfMonth, 1, 31, 1)} * *`;
    case "custom":
      return (s.custom || "").trim();
    default:
      return "0 9 * * *";
  }
}

/** State from a cron expression; any form that cannot be represented falls back to "custom". */
export function scheduleFromCron(expr: string | null | undefined): Schedule {
  const s = defaultSchedule();
  const text = String(expr || "").trim();
  if (!text) {
    s.freq = "none";
    return s;
  }
  const parts = text.split(/\s+/);
  const raw = expr || "";
  if (parts.length !== 5) {
    s.freq = "custom";
    s.custom = raw;
    return s;
  }
  const [mi = "", h = "", dom = "", mo = "", dow = ""] = parts;
  const isInt = (v: string): boolean => /^\d+$/.test(v);
  const hm = (): string => `${twoDigits(parseInt(h, 10))}:${twoDigits(parseInt(mi, 10))}`;
  const step = /^\*\/(\d+)$/.exec(mi);
  if (step && h === "*" && dom === "*" && mo === "*" && dow === "*") {
    s.freq = "minutes";
    s.everyMinutes = parseInt(step[1] ?? "", 10);
    return s;
  }
  if (isInt(mi) && h === "*" && dom === "*" && mo === "*" && dow === "*") {
    s.freq = "hourly";
    s.atMinute = parseInt(mi, 10);
    return s;
  }
  if (isInt(mi) && isInt(h) && dom === "*" && mo === "*" && dow === "*") {
    s.freq = "daily";
    s.time = hm();
    return s;
  }
  if (isInt(mi) && isInt(h) && dom === "*" && mo === "*" && /^[1-7](,[1-7])*$/.test(dow)) {
    const days = [...new Set(dow.split(",").map((x) => parseInt(x, 10)))];
    if (days.length) {
      s.freq = "weekly";
      s.weekdays = days;
      s.time = hm();
      return s;
    }
  }
  if (isInt(mi) && isInt(h) && isInt(dom) && mo === "*" && dow === "*") {
    s.freq = "monthly";
    s.dayOfMonth = parseInt(dom, 10);
    s.time = hm();
    return s;
  }
  s.freq = "custom";
  s.custom = raw;
  return s;
}

/** Readable summary, aligned with what the saved cron will actually do (bounds included). */
export function summarizeSchedule(s: Schedule): string {
  const time = s.time || "09:00";
  switch (s.freq) {
    case "none":
      return t("routines:schedule.summary.none");
    case "minutes":
      return t("routines:schedule.summary.minutes", { count: clampInt(s.everyMinutes, 1, 59, 1) });
    case "hourly":
      return t("routines:schedule.summary.hourly", { minute: twoDigits(clampInt(s.atMinute, 0, 59, 0)) });
    case "daily":
      return t("routines:schedule.summary.daily", { time });
    case "weekly": {
      const days = s.weekdays
        .slice()
        .sort((a, b) => a - b)
        .map((n) => (WEEKDAY_NAMES[n] ? t(WEEKDAY_NAMES[n]) : undefined))
        .join(", ");
      return days
        ? t("routines:schedule.summary.weekly_days", { days, time })
        : t("routines:schedule.summary.weekly", { time });
    }
    case "monthly":
      return t("routines:schedule.summary.monthly", { day: s.dayOfMonth || 1, time });
    case "custom":
      return t("routines:schedule.summary.custom");
    default:
      return "";
  }
}

export function cronToText(expr: string | null | undefined): string {
  return summarizeSchedule(scheduleFromCron(expr));
}
