// SPDX-License-Identifier: MIT
/** apps/core/test/notifications/schemas.test.ts — the notification row schema: each stored form gives its reading, a row that does not read is skipped and traced without failing the listing, and a proof over 10,000 seeded values. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { brancherJournal, readEach } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";

import { countRowSchema, cursorRowSchema, notificationRowSchema } from "../../src/notifications/row-schema";
import { countUnread, listNotifications } from "../../src/notifications/stockage";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
beforeEach(() => warn.mockClear());

const row = {
  id: 1,
  kind: "k",
  title: "t",
  body: "",
  ref_type: "",
  ref_id: null,
  read_at: null,
  created_at: 5.5,
};

describe("notification row", () => {
  it.each([
    [null, null],
    [5, 5],
    [1.5, 1.5],
    ["abc", "abc"],
    ["12", 12],
    ["-3", -3],
    [" 42 ", " 42 "],
    ["--5", "--5"],
    ["١٢", "١٢"],
    ["²", "²"],
    ["", ""],
    ["9007199254740993", "9007199254740993"],
  ])("a stored reference %j reads as %j", (stored, read) => {
    expect(notificationRowSchema.parse({ ...row, ref_id: stored }).ref_id).toEqual(read);
  });

  it.each([
    ["no id", { ...row, id: undefined }],
    ["a fractional id", { ...row, id: 1.5 }],
    ["a text instant", { ...row, created_at: "5" }],
    ["a missing title", { ...row, title: null }],
    ["a boolean reference", { ...row, ref_id: true }],
    ["a bigint id", { ...row, id: 1n }],
  ])("refuses %s", (_n, raw) => {
    expect(notificationRowSchema.safeParse(raw).success).toBe(false);
  });

  it("keeps the column order and drops what is not a column", () => {
    expect(Object.keys(notificationRowSchema.parse({ ...row, extra: 1 }))).toEqual(Object.keys(row));
  });

  it("a cursor row and a count row read numbers, a count may arrive as a bigint", () => {
    expect(cursorRowSchema.parse({ created_at: 3 }).created_at).toBe(3);
    expect(countRowSchema.parse({ n: 12n }).n).toBe(12);
    expect(countRowSchema.safeParse({ n: "12" }).success).toBe(false);
  });
});

describe("a row that does not read", () => {
  it("is skipped with one warning naming the field, the others are listed", () => {
    const rows = [row, { ...row, id: "x", title: "secret-title" }, { ...row, id: 2 }];
    expect(readEach(notificationRowSchema, rows, "[notifications] row").map((r) => r.id)).toEqual([1, 2]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("id");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("secret-title");
  });

  it("a listing and a count come from the database through the same schemas", async () => {
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      await t.base.run("INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES('a','s','h',0)");
      await t.base.run(
        "INSERT INTO notifications(owner_user_id, kind, title, body, ref_type, ref_id, created_at) VALUES(1,'k','t','','doc','12',1.0)",
      );
      expect((await listNotifications(t.base, 1, 5))[0]?.["ref_id"]).toBe(12);
      expect(await countUnread(t.base, 1)).toBe(1);
      expect(await countUnread(t.base, 2)).toBe(0);
    } finally {
      await t.fermer();
    }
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
const KEYS = ["__proto__", "constructor", "id", "kind", "title", "ref_id", "read_at", "created_at", "n"];
const SCALARS: unknown[] = [null, true, 0, 1, -1.5, "", "12", "abc", 7n, 2 ** 53, NaN, Infinity];
function junk(r: () => number, depth: number): unknown {
  const k = r();
  if (depth > 3 || k < 0.45) return SCALARS[Math.floor(r() * SCALARS.length)];
  if (k < 0.7) return Array.from({ length: Math.floor(r() * 3) }, () => junk(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 9); i > 0; i--)
    Object.defineProperty(o, KEYS[Math.floor(r() * KEYS.length)] ?? "x", {
      value: junk(r, depth + 1),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  return o;
}

describe("proof over 10,000 seeded values", () => {
  it.each([
    ["notificationRowSchema", notificationRowSchema],
    ["cursorRowSchema", cursorRowSchema],
    ["countRowSchema", countRowSchema],
  ] as const)("%s never throws and never changes its input", (_n, schema) => {
    const r = seeded(20261128);
    for (let i = 0; i < 10_000; i++) {
      const value = junk(r, 0);
      const before = structuredClone(value);
      schema.safeParse(value);
      expect(value).toEqual(before);
    }
  });
});
