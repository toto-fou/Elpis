// SPDX-License-Identifier: MIT
/** apps/toolhost/test/snapshot-schema.test.ts — the snapshot readers: a metadata file is read one at a time, counts that do not read are 0, agent frames that do not fit are refused, and arbitrary content never throws. */
import { describe, expect, it } from "vitest";

import { creationEventSchema, readSnapshotCounts, readSnapshotMeta } from "../src/sandbox/snapshot-schema";
import { arbitraryValue, seeded } from "./seeded";

const ID = "a".repeat(32);

describe("snapshot metadata", () => {
  it("reads the id and the date and gives back the object it read", () => {
    const raw = { id: ID, ts: 5, name: "n", duration_sec: 1.5 };
    const read = readSnapshotMeta(raw, ID);
    expect(read).toEqual({ id: ID, ts: 5, meta: raw });
    expect(read?.meta).toBe(raw);
  });

  it("reads a date written as a float, a long integer or no date at all", () => {
    expect(readSnapshotMeta({ id: ID, ts: 2.5 }, ID)?.ts).toBe(2.5);
    expect(readSnapshotMeta({ id: ID, ts: 12345678901234567890n }, ID)?.ts).toBe(12345678901234567000);
    expect(readSnapshotMeta({ id: ID }, ID)?.ts).toBe(0);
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
      expect(readSnapshotMeta(raw, ID), JSON.stringify(raw)).toBeNull();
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

describe("creation stream", () => {
  it("the creation stream is read back by event", () => {
    expect(creationEventSchema.parse({ event: "done", snapshot: { id: ID } })).toEqual({
      event: "done",
      snapshot: { id: ID },
    });
    expect(creationEventSchema.parse({ event: "progress", pct: 1 })).toEqual({ event: "progress" });
  });

  it("proof: arbitrary content never throws and is never modified", () => {
    const random = seeded(2814);
    for (let i = 0; i < 10_000; i++) {
      const value = arbitraryValue(random);
      const before = JSON.stringify(value);
      creationEventSchema.safeParse(value);
      readSnapshotMeta(value, ID);
      readSnapshotCounts(value);
      expect(JSON.stringify(value)).toBe(before);
    }
  });
});
