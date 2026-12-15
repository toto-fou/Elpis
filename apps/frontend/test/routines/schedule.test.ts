// SPDX-License-Identifier: MIT
/** apps/frontend/test/routines/schedule.test.ts — constructeur de planification : cron ⇄ état, bornes, repli en cron brut. */
import { describe, expect, it } from "vitest";

import {
  clampInt,
  cronFromSchedule,
  cronToText,
  scheduleFromCron,
  defaultSchedule,
  summarizeSchedule,
} from "../../src/features/routines/schedule";

describe("planification", () => {
  it("construit les cinq champs de chaque fréquence", () => {
    const base = defaultSchedule();
    expect(cronFromSchedule(base)).toBe("0 9 * * *");
    expect(cronFromSchedule({ ...base, freq: "none" })).toBe("");
    expect(cronFromSchedule({ ...base, freq: "minutes", everyMinutes: 90 })).toBe("*/59 * * * *");
    expect(cronFromSchedule({ ...base, freq: "hourly", atMinute: 15 })).toBe("15 * * * *");
    expect(cronFromSchedule({ ...base, freq: "weekly", weekdays: [5, 1], time: "07:30" })).toBe(
      "30 7 * * 1,5",
    );
    expect(cronFromSchedule({ ...base, freq: "monthly", dayOfMonth: 40 })).toBe("0 9 31 * *");
    expect(cronFromSchedule({ ...base, freq: "custom", custom: " 1 2 3 4 5 " })).toBe("1 2 3 4 5");
  });

  it("relit les expressions représentables et replie le reste en cron brut", () => {
    expect(scheduleFromCron("")).toMatchObject({ freq: "none" });
    expect(scheduleFromCron("*/10 * * * *")).toMatchObject({ freq: "minutes", everyMinutes: 10 });
    expect(scheduleFromCron("5 * * * *")).toMatchObject({ freq: "hourly", atMinute: 5 });
    expect(scheduleFromCron("30 8 * * *")).toMatchObject({ freq: "daily", time: "08:30" });
    expect(scheduleFromCron("0 9 * * 1,3,5")).toMatchObject({ freq: "weekly", weekdays: [1, 3, 5] });
    expect(scheduleFromCron("0 9 15 * *")).toMatchObject({ freq: "monthly", dayOfMonth: 15 });
    expect(scheduleFromCron("0 9 * * 1-5")).toMatchObject({ freq: "custom", custom: "0 9 * * 1-5" });
    expect(scheduleFromCron("0 9 * *")).toMatchObject({ freq: "custom" });
  });

  it("résume ce que le cron enregistré fera réellement", () => {
    expect(cronToText("*/90 * * * *")).toBe("Toutes les 59 minute(s)");
    expect(summarizeSchedule({ ...defaultSchedule(), freq: "minutes", everyMinutes: 90 })).toBe(
      "Toutes les 59 minute(s)",
    );
    expect(cronToText("0 9 * * 1,3")).toBe("Chaque lundi, mercredi à 09:00");
    expect(cronToText("")).toBe("Aucune planification (manuel / webhook)");
  });

  it("borne les entiers saisis", () => {
    expect(clampInt("abc", 0, 500, 0)).toBe(0);
    expect(clampInt("700", 0, 500, 0)).toBe(500);
    expect(clampInt(-3, 0, 500, 0)).toBe(0);
  });
});
