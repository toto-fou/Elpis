// SPDX-License-Identifier: MIT
/** packages/common/test/cron.test.ts — the day's start minutes read the expression exactly like the per-minute matcher. */
import { describe, expect, it } from "vitest";

import { cronDayMinutes, cronMatches } from "../src/cron";

/** Minutes of the day where `cronMatches` is true, by brute force. */
function byMinute(expr: string, day: Date): number[] {
  const out: number[] = [];
  for (let m = 0; m < 1440; m++)
    if (cronMatches(expr, new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, m))) out.push(m);
  return out;
}

describe("cron day minutes", () => {
  const exprs = [
    "0 9 * * *",
    "*/15 * * * *",
    "30 8-10 * * 1-5",
    "0,30 12 * * 7",
    "5 */6 14 12 *",
    "0 9 31 2 *",
    "x 9 * * *",
    "0 9 * *",
    "",
  ];
  const days = [new Date(2026, 11, 14), new Date(2026, 11, 20), new Date(2026, 1, 28)];
  it.each(exprs)("matches the per-minute reading for %j", (expr) => {
    for (const day of days) expect(cronDayMinutes(expr, day)).toEqual(byMinute(expr, day));
  });
});
