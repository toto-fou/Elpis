// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/routines/agenda.ts — week agenda of the routines: one column per day, one row per start time, slot overflow and next run, computed from the cron expressions. */
import { cronDayMinutes } from "@elpis/common/cron";

/** What the agenda reads of a routine. */
export interface AgendaRoutine {
  id: number;
  name: string;
  cron_expr: string;
  enabled: boolean;
  running_count: number;
  waiting_count: number;
}

export type PillState = "planned" | "waiting" | "running" | "off";

export interface AgendaPill {
  id: number;
  name: string;
  state: PillState;
}

export interface AgendaCell {
  pills: AgendaPill[];
  /** Routines starting at this minute when they exceed the slots; `null` otherwise. */
  over: number | null;
}

export interface AgendaRow {
  /** `now` (running or waiting today), `band` (fires many times a day) or `time` (one start time). */
  kind: "now" | "band" | "time";
  /** `HH:MM` for a time row; empty otherwise. */
  time: string;
  /** Minute of the day of a time row; -1 otherwise. */
  minute: number;
  /** Routine of a band row. */
  routineId: number | null;
  cells: AgendaCell[];
}

export interface AgendaWeek {
  /** Monday to Sunday, at midnight. */
  days: Date[];
  /** Index of today in `days`. */
  today: number;
  rows: AgendaRow[];
  /** Enabled routines without a schedule (webhook, chain, manual). */
  unscheduled: number[];
}

/** Starts a day may hold before the routine counts as a band row (every hour, every few minutes). */
const BAND_THRESHOLD = 6;
/** How far `nextRun` looks ahead, in days (eight covers any weekly schedule). */
const LOOKAHEAD_DAYS = 8;

const pad = (n: number): string => String(n).padStart(2, "0");
const timeOf = (minute: number): string => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

/** Monday at midnight of the week holding `now`. */
export function weekStart(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/** Minutes of the day (0 … 1439) at which the expression fires on `day`; a wall time the day skips (clocks forward) is left out. */
export function dayStarts(expr: string, day: Date): number[] {
  const [y, mo, d] = [day.getFullYear(), day.getMonth(), day.getDate()];
  const starts = cronDayMinutes(expr, day);
  if (new Date(y, mo, d).getTimezoneOffset() === new Date(y, mo, d + 1).getTimezoneOffset()) return starts;
  return starts.filter(
    (m) => new Date(y, mo, d, Math.floor(m / 60), m % 60).getHours() === Math.floor(m / 60),
  );
}

/** Next start strictly after `from`, at most eight days ahead; `null` without one. */
export function nextRun(expr: string, from: Date): Date | null {
  const fromMinute = from.getHours() * 60 + from.getMinutes();
  for (let i = 0; i <= LOOKAHEAD_DAYS; i++) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    const m = dayStarts(expr, day).find((x) => i > 0 || x > fromMinute);
    if (m !== undefined)
      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(m / 60), m % 60);
  }
  return null;
}

/** Week of `now`: running row, band rows, then one row per start time; routines past the slots at a minute are `waiting`, in id order like the scheduler. */
export function buildAgenda(routines: readonly AgendaRoutine[], now: Date, slots: number): AgendaWeek {
  const start = weekStart(now);
  const days = Array.from(
    { length: 7 },
    (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i),
  );
  const today = (now.getDay() + 6) % 7;
  const sorted = [...routines].sort((a, b) => a.id - b.id);
  const starts = new Map<number, number[][]>();
  const band = new Set<number>();
  const unscheduled: number[] = [];
  for (const r of sorted) {
    if (!r.cron_expr.trim()) {
      if (r.enabled) unscheduled.push(r.id);
      continue;
    }
    const perDay = days.map((d) => dayStarts(r.cron_expr, d));
    starts.set(r.id, perDay);
    if (perDay.some((s) => s.length > BAND_THRESHOLD)) band.add(r.id);
  }
  const pill = (r: AgendaRoutine, state: PillState): AgendaPill => ({ id: r.id, name: r.name, state });
  const rows: AgendaRow[] = [];
  const active = sorted.filter((r) => r.running_count > 0 || r.waiting_count > 0);
  if (active.length)
    rows.push({
      kind: "now",
      time: "",
      minute: -1,
      routineId: null,
      cells: days.map((_, i) => ({
        pills: i === today ? active.map((r) => pill(r, r.running_count > 0 ? "running" : "waiting")) : [],
        over: null,
      })),
    });
  for (const r of sorted) {
    if (!band.has(r.id)) continue;
    const perDay = starts.get(r.id) ?? [];
    rows.push({
      kind: "band",
      time: "",
      minute: -1,
      routineId: r.id,
      cells: perDay.map((s) => ({
        pills: s.length ? [pill(r, r.enabled ? "planned" : "off")] : [],
        over: null,
      })),
    });
  }
  const times = new Set<number>();
  for (const r of sorted)
    if (!band.has(r.id)) for (const s of starts.get(r.id) ?? []) for (const m of s) times.add(m);
  for (const minute of [...times].sort((a, b) => a - b)) {
    const cells = days.map((_, i): AgendaCell => {
      const firing = sorted.filter((r) => (starts.get(r.id)?.[i] ?? []).includes(minute));
      const counted = firing.filter((r) => r.enabled);
      const shown = firing.filter((r) => !band.has(r.id) || counted.length > slots);
      if (counted.length <= slots)
        return { pills: shown.map((r) => pill(r, r.enabled ? "planned" : "off")), over: null };
      const admitted = new Set(counted.slice(0, slots).map((r) => r.id));
      return {
        pills: shown.map((r) => pill(r, !r.enabled ? "off" : admitted.has(r.id) ? "planned" : "waiting")),
        over: counted.length,
      };
    });
    rows.push({ kind: "time", time: timeOf(minute), minute, routineId: null, cells });
  }
  return { days, today, rows, unscheduled };
}

/** Routines that will wait for a slot at their next start this week, from the agenda. */
export function waitingAhead(week: AgendaWeek, now: Date): Map<number, string> {
  const out = new Map<number, string>();
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  for (let i = week.today; i < 7; i++)
    for (const row of week.rows) {
      if (row.kind !== "time" || (i === week.today && row.minute <= nowMinute)) continue;
      for (const p of row.cells[i]?.pills ?? [])
        if (p.state === "waiting" && !out.has(p.id)) out.set(p.id, row.time);
    }
  return out;
}
