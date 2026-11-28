// SPDX-License-Identifier: MIT
/** apps/core/test/events/schemas.test.ts — the staff log line schema, the revocation id and the log rotation variables: each form gives its reading, and a proof over 10,000 seeded values. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";

import { cronMatches } from "../../src/events/cron";
import { logRecordToEvent } from "../../src/events/journal-staff";
import { staffLogLineSchema } from "../../src/events/log-line-schema";
import { applySessionRevocation } from "../../src/events/revocation";
import type { SystemEvents } from "../../src/events/systeme";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

describe("cron field that does not read", () => {
  it("never fires and leaves one warning that does not repeat the text", () => {
    warn.mockClear();
    const now = new Date(2026, 5, 4, 10, 30);
    expect(cronMatches("\u0663\u0660 secret-x * * *", now)).toBe(false);
    expect(cronMatches("\u0663\u0661 secret-x * * *", now)).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("cron_expr");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("secret-x");
  });
});

describe("staff log line", () => {
  it.each([
    [{}, true],
    [{ live: true }, true],
    [{ live: 1 }, true],
    [{ live: false }, false],
    [{ live: 0 }, false],
    [{ live: null }, false],
  ])("%j is live: %s", (raw, live) => {
    expect(staffLogLineSchema.parse(raw).live).toBe(live);
  });

  it.each([
    [{ live: "non" }],
    [{ live: "" }],
    [{ live: [] }],
    [{ live: 2 }],
    [{ service: 1 }],
    [{ category: true }],
    [{ message: ["a"] }],
    [{ message: { k: 1 } }],
  ])("%j does not read: the line is not relayed", (raw) => {
    expect(staffLogLineSchema.safeParse(raw).success).toBe(false);
    expect(logRecordToEvent(raw)).toBeNull();
  });

  it("null text fields read as absent", () => {
    expect(logRecordToEvent({ service: null, category: null, message: null })?.message).toBe("[?/?] ");
  });
});

describe("revoked account id", () => {
  const evenements = { disconnectSession: () => 1, disconnectUser: () => 2 } as unknown as SystemEvents;
  const closes = async (uid: unknown): Promise<unknown> =>
    (await applySessionRevocation({ type: "session_revoked", uid }, { systemEvents: evenements }))?.uid;
  it.each([
    [7, 7],
    ["7", undefined],
    [null, null],
    [7.5, undefined],
    [true, undefined],
    [" 7 ", undefined],
    ["7a", undefined],
    ["", undefined],
    [[7], undefined],
    [2 ** 60, undefined],
    [-1, -1],
  ])("uid %j closes the streams of %j", async (uid, expected) => {
    expect(await closes(uid)).toBe(expected);
  });
});

describe("log rotation variables", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it.each([
    [{ ELPIS_APP_LOG_MAX_MO: "16", ELPIS_APP_LOG_ROTATIONS: "5" }, 16 * 1024 * 1024, 5],
    [{}, 8 * 1024 * 1024, 3],
    [{ ELPIS_APP_LOG_MAX_MO: "0", ELPIS_APP_LOG_ROTATIONS: "51" }, 8 * 1024 * 1024, 3],
    [{ ELPIS_APP_LOG_MAX_MO: "8abc", ELPIS_APP_LOG_ROTATIONS: " " }, 8 * 1024 * 1024, 3],
    [{ ELPIS_APP_LOG_MAX_MO: "2.5" }, 8 * 1024 * 1024, 3],
  ])("%j gives %s bytes and %s rotations", async (env, bytes, rotations) => {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const m = await import("../../src/events/journal-commun");
    expect([m.LOG_MAX_BYTES, m.KEPT_ROTATIONS]).toEqual([bytes, rotations]);
  });
});

/** mulberry32: a small seeded generator, so a failing case can be replayed. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const KEYS = ["__proto__", "constructor", "live", "service", "category", "message", "level", "ts"];
const SCALARS: unknown[] = [null, true, false, 0, 1, -1.5, "", "abc", 7n, 2 ** 53, NaN, Infinity];
function junk(r: () => number, depth: number): unknown {
  const k = r();
  if (depth > 3 || k < 0.45) return SCALARS[Math.floor(r() * SCALARS.length)];
  if (k < 0.7) return Array.from({ length: Math.floor(r() * 3) }, () => junk(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 6); i > 0; i--)
    Object.defineProperty(o, KEYS[Math.floor(r() * KEYS.length)] ?? "x", {
      value: junk(r, depth + 1),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  return o;
}

describe("proof over 10,000 seeded values", () => {
  it("logRecordToEvent never throws and never changes its input", () => {
    const r = seeded(20261128);
    for (let i = 0; i < 10_000; i++) {
      const value = junk(r, 0);
      if (value === null || typeof value !== "object" || Array.isArray(value)) continue;
      const before = structuredClone(value);
      const ev = logRecordToEvent(value as Record<string, unknown>);
      expect(value).toEqual(before);
      if (ev !== null) expect(typeof ev["message"]).toBe("string");
    }
  });
});
