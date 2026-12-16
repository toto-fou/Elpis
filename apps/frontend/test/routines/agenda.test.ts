// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/agenda.test.ts — week agenda: start rows, hourly band, slot overflow in id order, next run, running row. */
import { describe, expect, it } from "vitest";

import { buildAgenda, dayStarts, nextRun, waitingAhead, weekStart } from "../../src/features/routines/agenda";
import type { AgendaRoutine } from "../../src/features/routines/agenda";

/** Monday 14 December 2026, 08:40 local time. */
const NOW = new Date(2026, 11, 14, 8, 40);

const routine = (id: number, cron_expr: string, extra: Partial<AgendaRoutine> = {}): AgendaRoutine => ({
  id,
  name: `R${id}`,
  cron_expr,
  enabled: true,
  running_count: 0,
  waiting_count: 0,
  ...extra,
});

describe("routines agenda", () => {
  it("starts the week on Monday and finds today", () => {
    const week = buildAgenda([], NOW, 5);
    expect(weekStart(NOW).getDate()).toBe(14);
    expect(week.days.map((d) => d.getDate())).toEqual([14, 15, 16, 17, 18, 19, 20]);
    expect(week.today).toBe(0);
    expect(week.rows).toEqual([]);
  });

  it("lists the minutes a day fires", () => {
    expect(dayStarts("30 9 * * 1-5", new Date(2026, 11, 14))).toEqual([570]);
    expect(dayStarts("30 9 * * 1-5", new Date(2026, 11, 19))).toEqual([]);
    expect(dayStarts("", new Date(2026, 11, 14))).toEqual([]);
  });

  it("gives an hourly routine its own band row and one row per start time", () => {
    const week = buildAgenda(
      [routine(1, "0 9 * * *"), routine(2, "0 * * * *"), routine(3, "0 17 * * 5")],
      NOW,
      5,
    );
    expect(week.rows.map((r) => [r.kind, r.time, r.routineId])).toEqual([
      ["band", "", 2],
      ["time", "09:00", null],
      ["time", "17:00", null],
    ]);
    const friday = week.rows[2]?.cells[4];
    expect(friday?.pills.map((p) => p.id)).toEqual([3]);
    expect(week.rows[2]?.cells[0]?.pills).toEqual([]);
  });

  it("marks the routines past the slots as waiting, in id order, with the band routine shown", () => {
    const routines = [
      routine(1, "0 9 * * *"),
      routine(2, "0 9 * * *"),
      routine(3, "0 9 * * *"),
      routine(4, "0 * * * *"),
    ];
    const week = buildAgenda(routines, NOW, 3);
    const nine = week.rows.find((r) => r.time === "09:00");
    expect(nine?.cells[0]?.over).toBe(4);
    expect(nine?.cells[0]?.pills.map((p) => [p.id, p.state])).toEqual([
      [1, "planned"],
      [2, "planned"],
      [3, "planned"],
      [4, "waiting"],
    ]);
    expect(waitingAhead(week, NOW).get(4)).toBe("09:00");
    const sundayLate = new Date(2026, 11, 20, 9, 30);
    expect(waitingAhead(buildAgenda(routines, sundayLate, 3), sundayLate).has(4)).toBe(false);
  });

  it("does not count a paused routine against the slots", () => {
    const week = buildAgenda(
      [routine(1, "0 9 * * *"), routine(2, "0 9 * * *", { enabled: false }), routine(3, "0 9 * * *")],
      NOW,
      2,
    );
    const cell = week.rows.find((r) => r.time === "09:00")?.cells[0];
    expect(cell?.over).toBeNull();
    expect(cell?.pills.map((p) => p.state)).toEqual(["planned", "off", "planned"]);
  });

  it("shows running and waiting routines today, and unscheduled ones apart", () => {
    const week = buildAgenda(
      [routine(1, "", { running_count: 1 }), routine(2, "", { waiting_count: 1 }), routine(3, "")],
      NOW,
      5,
    );
    expect(week.rows[0]?.kind).toBe("now");
    expect(week.rows[0]?.cells[0]?.pills.map((p) => p.state)).toEqual(["running", "waiting"]);
    expect(week.rows[0]?.cells[1]?.pills).toEqual([]);
    expect(week.unscheduled).toEqual([1, 2, 3]);
  });

  it("finds the next run after now, and none without a schedule", () => {
    expect(nextRun("0 9 * * *", NOW)).toEqual(new Date(2026, 11, 14, 9, 0));
    expect(nextRun("0 9 * * 7", NOW)).toEqual(new Date(2026, 11, 20, 9, 0));
    expect(nextRun("", NOW)).toBeNull();
    expect(nextRun("0 9 31 2 *", NOW)).toBeNull();
  });

  it("leaves out a wall time the day skips when clocks go forward", () => {
    const day = new Date(2026, 2, 29);
    const skipped = new Date(2026, 2, 29, 2, 30).getHours() !== 2;
    expect(dayStarts("30 2 * * *", day)).toEqual(skipped ? [] : [150]);
    expect(dayStarts("30 3 * * *", day)).toEqual([210]);
  });
});
