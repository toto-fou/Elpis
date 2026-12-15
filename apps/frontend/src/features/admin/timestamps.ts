// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/timestamps.ts — console dates: local time on screen, ISO UTC in the tooltip, from a `ts` in seconds. */
import { formatDate } from "../../platform/format";

/** Formatter of the interface language for fixed options (read in a render, it follows a change of language). */
export function dateFormatter(options: Intl.DateTimeFormatOptions): (d: Date | number) => string {
  return (d) => formatDate(d, options);
}

const fullLocal = dateFormatter({
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});
export const shortLocal = dateFormatter({ dateStyle: "short", timeStyle: "short" });
const serverDay = dateFormatter({ year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" });

const secondsDate = (ts: unknown): Date | null => {
  const n = Number(ts);
  if (!ts || !Number.isFinite(n)) return null;
  const d = new Date(n * 1000);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Local date and time with seconds, or "" if `ts` is empty or unreadable. */
export function localDateTime(ts: unknown): string {
  const d = secondsDate(ts);
  return d ? fullLocal(d) : "";
}

/** The same instant in ISO 8601 UTC (`2026-11-07T10:30:00.000Z`) for the tooltip, or "". */
export function isoUtc(ts: unknown): string {
  return secondsDate(ts)?.toISOString() ?? "";
}

/** Short local date and time, or "—" if `ts` is empty or unreadable. */
export function shortDateTime(ts: unknown): string {
  const d = secondsDate(ts);
  return d ? shortLocal(d) : "—";
}

/** Day `YYYY-MM-DD` in the interface language (the server's day, no time zone conversion); any other value is returned as is. */
export function formatServerDay(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m ? serverDay(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : date;
}
