// SPDX-License-Identifier: MIT
/** apps/toolhost/test/snapshot-schema.test.ts — the snapshot readers: a metadata file is read one at a time, counts that do not read are 0, agent frames that do not fit are refused, and arbitrary content never throws. */
import { describe, expect, it } from "vitest";

import {
  archiveCountsSchema,
  archiveProgressSchema,
  creationEventSchema,
  extractionReportSchema,
  readSnapshotCounts,
  readSnapshotMeta,
} from "../src/sandbox/snapshot-schema";
import { arbitraryValue, pick, seeded } from "./seeded";

const ID = "a".repeat(32);

describe("snapshot metadata", () => {
  it("reads the id and the date and gives back the object it read", () => {
    const raw = { id: ID, ts: 5, name: "n", duration_sec: 1.5 };
    const read = readSnapshotMeta(raw);
    expect(read).toEqual({ id: ID, ts: 5, meta: raw });
    expect(read?.meta).toBe(raw);
  });

  it("reads a date written as a float, a long integer or no date at all", () => {
    expect(readSnapshotMeta({ id: ID, ts: 2.5 })?.ts).toBe(2.5);
    expect(readSnapshotMeta({ id: ID, ts: 12345678901234567890n })?.ts).toBe(12345678901234567000);
    expect(readSnapshotMeta({ id: ID })?.ts).toBe(0);
  });

  it("skips what holds no readable id or date", () => {
    for (const raw of [
      null,
      [],
      "x",
      5,
      {},
      { id: null },
      { id: 5 },
      { id: "abc" },
      { id: ID.toUpperCase() },
      { id: `../${ID}` },
      { id: ID, ts: null },
      { id: ID, ts: "5" },
      { id: ID, ts: true },
      { id: ID, ts: [] },
      { id: ID, ts: Number.NaN },
    ])
      expect(readSnapshotMeta(raw), JSON.stringify(raw)).toBeNull();
  });

  it("counts that do not read are 0", () => {
    expect(readSnapshotCounts({ file_count: 3, src_bytes: 9 })).toEqual({ files: 3, bytes: 9 });
    for (const raw of [
      null,
      [],
      "x",
      {},
      { file_count: "3", src_bytes: 1.5 },
      { file_count: -1, src_bytes: true },
    ])
      expect(readSnapshotCounts(raw), JSON.stringify(raw)).toEqual({ files: 0, bytes: 0 });
  });
});

describe("agent frames", () => {
  it("read counts, with 0 for none, and a long integer as a number", () => {
    expect(archiveCountsSchema.parse({ files: 2, bytes: 10 })).toEqual({ files: 2, bytes: 10 });
    expect(archiveCountsSchema.parse({ files: null })).toEqual({ files: 0, bytes: 0 });
    expect(archiveCountsSchema.parse({ bytes: 10n ** 15n }).bytes).toBe(1e15);
    expect(archiveProgressSchema.parse({ files: 1, bytes: 5 }).current).toBe("");
    expect(extractionReportSchema.parse({ conflict_paths: ["a", 5, null] }).conflict_paths).toEqual(["a"]);
  });

  it("refuse a count that is not a non-negative integer and a name that is not text", () => {
    for (const bad of ["3", 1.5, -1, true, [1]])
      expect(archiveCountsSchema.safeParse({ files: bad }).success).toBe(false);
    expect(archiveProgressSchema.safeParse({ current: 5 }).success).toBe(false);
    expect(extractionReportSchema.safeParse([1]).success).toBe(false);
  });

  it("the creation stream is read back by event", () => {
    expect(creationEventSchema.parse({ event: "done", snapshot: { id: ID } })).toEqual({
      event: "done",
      snapshot: { id: ID },
    });
    expect(creationEventSchema.parse({ event: "progress", pct: 1 })).toEqual({ event: "progress" });
  });

  it("proof: arbitrary content gives a value or a refusal and is never modified", () => {
    const random = seeded(2814);
    const schemas = [archiveCountsSchema, archiveProgressSchema, extractionReportSchema, creationEventSchema];
    for (let i = 0; i < 10_000; i++) {
      const value = arbitraryValue(random);
      const before = JSON.stringify(value);
      pick(random, schemas).safeParse(value);
      readSnapshotMeta(value);
      readSnapshotCounts(value);
      expect(JSON.stringify(value)).toBe(before);
    }
  });
});
