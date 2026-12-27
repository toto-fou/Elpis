// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/welcome-phrases.test.ts — the question of a new chat suits the hour, the day and the time of year, stays for the day and changes the next. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { welcomeQuestion, QUESTIONS, moments } from "../../../src/features/chat/page/welcome-phrases";
import { t } from "../../../src/platform/i18n";

const at = (text: string): string[] => moments(new Date(text));

describe("welcome phrases", () => {
  beforeEach(() => localStorage.clear());

  it("the moments of a date", () => {
    expect(at("2026-05-14T04:59:00")).toEqual(["any", "night"]);
    expect(at("2026-05-14T05:00:00")).toEqual(["any", "morning"]);
    expect(at("2026-07-13T12:00:00")).toEqual(["any", "afternoon", "monday", "summer"]);
    expect(at("2026-10-16T18:00:00")).toEqual(["any", "evening", "friday"]);
    expect(at("2026-02-28T23:00:00")).toEqual(["any", "night", "weekend"]);
    expect(at("2026-03-19T10:00:00")).toEqual(["any", "morning"]);
    expect(at("2026-03-20T10:00:00")).toEqual(["any", "morning", "friday", "spring"]);
    expect(at("2026-09-16T10:00:00")).toEqual(["any", "morning", "september"]);
    expect(at("2026-12-20T10:00:00")).toEqual(["any", "morning", "weekend", "year_end"]);
    expect(at("2026-01-15T10:00:00")).toEqual(["any", "morning", "new_year"]);
  });

  it("one question for the day, replaced when the hour no longer suits it", () => {
    for (let day = 1; day <= 28; day += 1) {
      const morning = welcomeQuestion(new Date(2026, 4, day, 8));
      expect(welcomeQuestion(new Date(2026, 4, day, 11, 59))).toEqual(morning);
      const evening = welcomeQuestion(new Date(2026, 4, day, 20));
      if (morning.includes(".morning.")) expect(evening).not.toBe(morning);
      else expect(evening).toBe(morning);
      expect(evening).not.toContain(".morning.");
    }
  });

  // Twenty years of mornings: a phrase of a short period is missed less than once in a million runs.
  it("not the same as the three before, and all of those that suit come", () => {
    const keys = Array.from({ length: 7300 }, (_, i) => welcomeQuestion(new Date(2026, 4, 1 + i, 9)));
    expect(keys.every((k, i) => !keys.slice(Math.max(0, i - 3), i).includes(k))).toBe(true);
    expect(new Set(keys)).toEqual(
      new Set(QUESTIONS.keys.filter((k) => !/\.(afternoon|evening|night)\./.test(k))),
    );
  });

  it("a closed storage does not prevent a question", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("closed");
      },
      setItem: () => {
        throw new Error("closed");
      },
    });
    expect(QUESTIONS.keys).toContain(welcomeQuestion());
    vi.unstubAllGlobals();
  });

  it("every phrase is a question, and every moment has some", () => {
    for (const key of QUESTIONS.keys) expect(t(key)).toMatch(/\?$/);
    for (let month = 0; month < 12; month += 1)
      for (let day = 1; day <= 28; day += 1)
        for (const m of moments(new Date(2026, month, day, (day * 5) % 24)))
          expect(
            QUESTIONS.keys.some((k) => k.split(".")[3] === m),
            m,
          ).toBe(true);
  });
});
