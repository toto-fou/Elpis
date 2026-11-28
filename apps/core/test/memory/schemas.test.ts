// SPDX-License-Identifier: MIT
/** apps/core/test/memory/schemas.test.ts — the journal line, audit line and session row schemas: each form gives its reading, a line that does not read is skipped and traced, and a proof over 10,000 seeded values. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { brancherJournal } from "@elpis/common";

import { auditLineSchema } from "../../src/memory/audit-schema";
import { append, isUndone, JOURNAL_NAME, MAX_RECORDS, records } from "../../src/memory/journal";
import { journalRecordSchema, undoLinkSchema } from "../../src/memory/journal-schema";
import { readRows } from "../../src/memory/read-rows";
import { passageRowSchema, sessionMessageRowSchema } from "../../src/memory/session-rows-schema";

const warn = vi.fn();
brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
beforeEach(() => warn.mockClear());

async function journalWith(lines: string[]): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "elpis-memory-schemas-"));
  dirs.push(dir);
  await writeFile(path.join(dir, JOURNAL_NAME), lines.join("\n") + "\n", "utf8");
  return dir;
}

describe("journal line", () => {
  const ok = { op: "a1" };
  const readable: [string, unknown, unknown][] = [
    [
      "only an op",
      ok,
      {
        op: "a1",
        action: null,
        store: null,
        source: null,
        title: null,
        chat_id: null,
        before: [],
        after: [],
      },
    ],
    ["null lists", { ...ok, before: null, after: null }, { before: [], after: [] }],
    ["lists of text", { ...ok, before: ["a"], after: ["a", "b"] }, { before: ["a"], after: ["a", "b"] }],
    ["a date is not read", { ...ok, ts: { any: 1 } }, { op: "a1" }],
    ["unknown keys are dropped", { ...ok, undo_of: "x", extra: 1 }, { op: "a1" }],
  ];
  it.each(readable)("reads %s", (_n, raw, expected) => {
    expect(journalRecordSchema.parse(raw)).toMatchObject(expected as object);
  });

  const refused: [string, unknown][] = [
    ["no op", {}],
    ["empty op", { op: "" }],
    ["numeric op", { op: 5 }],
    ["null op", { op: null }],
    ["text for a list", { ...ok, before: "ab" }],
    ["an object for a list", { ...ok, after: { k: 1 } }],
    ["a number in a list", { ...ok, after: ["a", 1] }],
    ["a number for the chat", { ...ok, chat_id: 7 }],
    ["not an object", [1, 2]],
    ["null", null],
  ];
  it.each(refused)("refuses %s", (_n, raw) => {
    expect(journalRecordSchema.safeParse(raw).success).toBe(false);
  });

  it("reads the undo link of a line whatever its other fields hold", () => {
    expect(undoLinkSchema.parse({ undo_of: "aaaa1111", before: "xy", op: 5 })).toEqual({
      undo_of: "aaaa1111",
    });
    expect(undoLinkSchema.safeParse({ undo_of: 5 }).success).toBe(false);
  });
});

describe("journal file", () => {
  it("skips a line that does not read, with one trace; a trim cuts by line count whatever the lines hold", async () => {
    const good = (i: number): string =>
      JSON.stringify({
        op: `op${String(i).padStart(6, "0")}`,
        store: "memory",
        before: [],
        after: [`n${i}`],
      });
    const lines = [good(1), '{"op": "bad00001", "after": "xy"}', "{{", '{"op": 5}', good(2)];
    const dir = await journalWith(lines);
    expect((await records(dir)).map((r) => r.op)).toEqual(["op000001", "op000002"]);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("journal line skipped"))).toHaveLength(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("xy");
    const many = [...lines, ...Array.from({ length: MAX_RECORDS + 60 }, (_v, i) => good(i + 10))];
    const big = await journalWith(many);
    await append(big, { action: "add", store: "memory", before: [], after: ["z"] });
    const kept = (await readFile(path.join(big, JOURNAL_NAME), "utf8")).split("\n").filter(Boolean);
    expect(kept).toHaveLength(MAX_RECORDS);
    expect(kept.at(-1)).toContain('"after": ["z"]');
  });

  it("an undo line stays declared when its entries do not read", async () => {
    const dir = await journalWith([
      JSON.stringify({ op: "aaaa1111", before: [], after: ["x"] }),
      JSON.stringify({ op: "bbbb2222", undo_of: "aaaa1111", before: "x", after: 3 }),
    ]);
    expect((await records(dir)).map((r) => r.op)).toEqual(["aaaa1111"]);
    expect(await isUndone(dir, "aaaa1111")).toBe(true);
    expect(await isUndone(dir, "bbbb2222")).toBe(false);
  });
});

describe("audit line", () => {
  it.each([
    [{ ok: true }, true],
    [{ ok: 1 }, true],
    [{ ok: 0 }, false],
    [{ ok: false }, false],
    [{}, false],
    [{ ok: null }, false],
  ])("ok %j reads %s", (raw, ok) => {
    expect(auditLineSchema.parse(raw).ok).toBe(ok);
  });
  it.each([{ ok: "yes" }, { ok: 2 }, { action: 5 }, { error_code: [] }, { error: {} }, [1], "x"])(
    "refuses %j",
    (raw) => {
      expect(auditLineSchema.safeParse(raw).success).toBe(false);
    },
  );
});

describe("session rows", () => {
  const row = { app: "chat", session_id: "s", scope_key: "", role: "user", content: "c", ts: 1.5 };
  it("reads the columns of a row and drops the ranking column", () => {
    expect(sessionMessageRowSchema.parse({ ...row, rank_score: -2 })).toEqual(row);
    expect(
      passageRowSchema.parse({ id: 4, app: "chat", session_id: "s", role: "user", content: "c", ts: 1 }).id,
    ).toBe(4);
  });
  it("skips the rows that do not read and keeps the others, with one trace naming the field", () => {
    const rows = [row, { ...row, content: null }, { ...row, ts: "1" }, row];
    expect(readRows(sessionMessageRowSchema, rows, "[test] rows")).toEqual([row, row]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain("content");
    expect(String(warn.mock.calls[0]?.[0])).not.toContain('"1"');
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
const KEYS = [
  "__proto__",
  "constructor",
  "op",
  "ts",
  "before",
  "after",
  "ok",
  "action",
  "undo_of",
  "content",
  "id",
];
const SCALARS: unknown[] = [null, true, false, 0, 1, -1.5, "", "abc", "a1", 2 ** 53, NaN, Infinity];
function junk(r: () => number, depth: number): unknown {
  const k = r();
  if (depth > 4 || k < 0.45) return SCALARS[Math.floor(r() * SCALARS.length)];
  if (k < 0.7) return Array.from({ length: Math.floor(r() * 4) }, () => junk(r, depth + 1));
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
  it.each([
    ["journalRecordSchema", journalRecordSchema],
    ["undoLinkSchema", undoLinkSchema],
    ["auditLineSchema", auditLineSchema],
    ["sessionMessageRowSchema", sessionMessageRowSchema],
  ] as const)("%s never throws, never changes its input and re-reads its own output", (_n, schema) => {
    const r = seeded(20261128);
    for (let i = 0; i < 10_000; i++) {
      const value = junk(r, 0);
      const before = structuredClone(value);
      const res = schema.safeParse(value);
      expect(value).toEqual(before);
      if (res.success) expect(schema.safeParse(res.data).success).toBe(true);
    }
  });
});
