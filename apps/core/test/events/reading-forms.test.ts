// SPDX-License-Identifier: MIT
/** apps/core/test/events/reading-forms.test.ts — events: what the cron fields, the journal lines relayed to the staff, the recipient of an account-scoped event, a revocation payload and a log broadcast give for each form they receive. */
import { describe, expect, it, vi } from "vitest";

import { cronMatches } from "../../src/events/cron";
import { logRecordToEvent } from "../../src/events/journal-staff";
import { applySessionRevocation } from "../../src/events/revocation";
import { FileAttente } from "../../src/events/file";
import { SystemEvents } from "../../src/events/systeme";
import type { ElementSysteme, Message, SystemEvents as Bus } from "../../src/events/systeme";

/** Thursday 4 June 2026, 10:30. */
const NOW = new Date(2026, 5, 4, 10, 30);

describe("cron fields", () => {
  it.each([
    ["* * * * *", true],
    ["30 10 4 6 4", true],
    ["+30 10 * * *", true],
    ["29 10 * * *", false],
    ["*/15 * * * *", true],
    ["*/7 * * * *", false],
    ["*/0 * * * *", false],
    ["*/x * * * *", false],
    ["*/ * * * *", false],
    ["25-35 * * * *", true],
    ["31-35 * * * *", false],
    ["1-2-3 * * * *", false],
    ["a-35 * * * *", false],
    ["5,30,45 * * * *", true],
    ["5,x,30 * * * *", false],
    ["5,,30 * * * *", false],
    ["30 10 * * 1-5", true],
    ["30 10 * * 6,7", false],
    ["", false],
    ["* * * *", false],
    ["* * * * * *", false],
    ["   30   10 * * *  ", true],
    ["abc * * * *", false],
    ["-5 * * * *", false],
  ])("%j matches: %s", (expr, expected) => {
    expect(cronMatches(expr, NOW)).toBe(expected);
  });
});

describe("journal lines relayed to the staff", () => {
  const full = { message: "x", service: "main", category: "app", level: "INFO", ts: 1.5, extra: 1 };
  it("a full line becomes a console event, the fields beyond the text forwarded as written", () => {
    expect(logRecordToEvent(full)).toEqual({
      type: "log",
      message: "[main/app] x",
      level: "INFO",
      category: "app",
      service: "main",
      ts: 1.5,
    });
  });
  it("absent fields take their defaults", () => {
    expect(logRecordToEvent({ message: "x" })).toEqual({
      type: "log",
      message: "[?/?] x",
      level: "INFO",
      category: null,
      service: null,
      ts: null,
    });
    expect(logRecordToEvent({})?.message).toBe("[?/?] ");
  });
  it.each([[{ message: "x", live: false }], [{ message: "x", live: 0 }], [{ message: "x", live: null }]])(
    "%j is forensic only and not relayed",
    (rec) => {
      expect(logRecordToEvent(rec)).toBeNull();
    },
  );
  it.each([[true], [1]])("live %j is relayed", (live) => {
    expect(logRecordToEvent({ message: "x", live })?.message).toBe("[?/?] x");
  });
  it("level, ts and the other forwarded fields are copied as the file holds them", () => {
    expect(logRecordToEvent({ level: 5, ts: "2026" })).toMatchObject({ level: 5, ts: "2026" });
  });
});

function busAvec(...uids: number[]): { bus: Bus; files: FileAttente<ElementSysteme>[] } {
  const bus = new SystemEvents();
  const files = uids.map((uid) => {
    const file = new FileAttente<ElementSysteme>();
    bus.clients.set(file, { staff: false, uid, journal: false });
    return file;
  });
  return { bus, files };
}

describe("recipient of an account-scoped event", () => {
  it.each([
    [{ user_id: 2 }, [0, 1]],
    [{ user_id: 99 }, [0, 0]],
    [{}, [0, 0]],
    [{ user_id: null }, [0, 0]],
    [{ user_id: "abc" }, [0, 0]],
  ])("data %j reaches the accounts %j", (data, sizes) => {
    const { bus, files } = busAvec(1, 2);
    bus.broadcast({ type: "chat_wake", data });
    expect(files.map((f) => f.taille)).toEqual(sizes);
  });
  it("an event without data is dropped", () => {
    const { bus, files } = busAvec(1);
    bus.broadcast({ type: "notification" });
    expect(files[0]?.taille).toBe(0);
  });
});

describe("log broadcast", () => {
  it("writes level upper-cased, category and message to the shared journal, with defaults", () => {
    const ecrire = vi.fn();
    const bus = new SystemEvents({ ecrireJournal: ecrire });
    bus.broadcast({ type: "log", level: "warning", category: "llm", message: "m" });
    bus.broadcast({ type: "log", message: "sans niveau" });
    bus.broadcast({ type: "log" } as Message);
    expect(ecrire.mock.calls.map((c) => c[0])).toEqual([
      { level: "WARNING", category: "llm", message: "m", logger: "system_events" },
      { level: "INFO", category: "app", message: "sans niveau", logger: "system_events" },
      { level: "INFO", category: "app", message: "", logger: "system_events" },
    ]);
  });
});

describe("revocation payload", () => {
  const evenements = { disconnectSession: () => 1, disconnectUser: () => 2 } as unknown as Bus;
  it.each([
    [7, 7],
    [null, null],
    [undefined, null],
  ])("uid %j closes the streams of %j", async (uid, expected) => {
    const r = await applySessionRevocation({ type: "session_revoked", uid }, { systemEvents: evenements });
    expect(r?.uid).toBe(expected);
  });
  it.each(["abc", "5", 5.5, true])(
    "a uid that is not a whole number (%j) reads as invalid: nothing is closed and a warning is logged",
    async (uid) => {
      const warn = vi.fn();
      const journal = { warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() };
      const r = await applySessionRevocation(
        { type: "session_revoked", uid },
        { systemEvents: evenements, journal: journal as never },
      );
      expect(r).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    },
  );
});
