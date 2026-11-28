// SPDX-License-Identifier: MIT
/** apps/core/test/memory/json-text.test.ts — the memory journal as JSON lines: what a write leaves on disk and what a read takes from it, compared on parsed values. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { append, journalPath, origins, records, reglerJournalPourTests } from "../../src/memory/journal";

let dir: string;
let restore: () => void;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "elpis-memory-json-"));
  restore = reglerJournalPourTests({ horloge: () => 1_700_000_000, jeton: () => "op1" });
});
afterEach(async () => {
  restore();
  await rm(dir, { recursive: true, force: true });
});

describe("memory journal lines", () => {
  it("a write is one JSON line ending with a newline, non-ASCII entries as is", async () => {
    const op = await append(dir, {
      action: "add",
      store: "memory",
      before: [],
      after: ["préférence : thé", "日本"],
      chat_id: "c1",
      title: "Réglages",
    });
    expect(op).toBe("op1");
    const text = await readFile(journalPath(dir), "utf8");
    expect(text.endsWith("}\n")).toBe(true);
    expect(text.split("\n")).toHaveLength(2);
    expect(text).toContain("préférence : thé");
    const line = JSON.parse(text) as Record<string, unknown>;
    expect({ ...line, ts: Number(line["ts"]) }).toEqual({
      op: "op1",
      ts: 1_700_000_000,
      source: "tool",
      action: "add",
      store: "memory",
      chat_id: "c1",
      title: "Réglages",
      before: [],
      after: ["préférence : thé", "日本"],
    });
  });

  it("lines that are not JSON objects are skipped; a whole-number float date is read as that number", async () => {
    const lines = [
      "not json",
      "[1]",
      '{"op": "a", "ts": 1700000000.0, "store": "memory", "source": "tool", "before": [], "after": ["é"]}',
      '{"op":"b","ts":1700000001.5,"store":"memory","source":"tool","before":["é"],"after":[]}',
    ];
    await writeFile(journalPath(dir), lines.join("\n") + "\n", "utf8");
    const read = await records(dir);
    expect(read.map((r) => [r.op, Number(r.ts), r.before, r.after])).toEqual([
      ["a", 1_700_000_000, [], ["é"]],
      ["b", 1_700_000_001.5, ["é"], []],
    ]);
    const [origin] = await origins(dir, "memory", ["é"]);
    expect(origin === null || origin === undefined ? null : [origin.op, Number(origin.ts)]).toEqual([
      "a",
      1_700_000_000,
    ]);
  });
});
