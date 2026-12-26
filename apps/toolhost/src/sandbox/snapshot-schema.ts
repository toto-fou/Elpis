// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/snapshot-schema.ts — what the snapshot routes read: the metadata file stored next to each archive (one item at a time: a file that does not read is skipped, never fails the listing), the frames of the agent's archive and extraction, and the lines of the creation stream. */
import { estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

export const SNAP_ID_RE = /^[0-9a-f]{32}$/u;

/** The date of a snapshot: a number of seconds, as the writer stores it (an integer), or a long integer. */
const dateForm = z.union([z.number().refine(Number.isFinite), z.bigint().transform(Number)]);

const identityKeys = z.object({ id: z.string().regex(SNAP_ID_RE), ts: dateForm.optional() });

export interface SnapshotMeta {
  readonly id: string;
  /** Seconds; 0 when the file holds no date. */
  readonly ts: number;
  /** The object read from the file: what the listing gives back, never a copy. */
  readonly meta: Dict;
}

/** A snapshot's metadata as read from the file named `stem`, or `null` (traced by the 32-hex stem, never the content) when it holds no readable id or date. */
export function readSnapshotMeta(raw: unknown, stem: string): SnapshotMeta | null {
  const label = `snapshots: the metadata file ${SNAP_ID_RE.test(stem) ? stem : "(not an id)"} was skipped`;
  if (!estDict(raw)) {
    warnThrottled(label, new Error("not an object"));
    return null;
  }
  const keys = identityKeys.safeParse(raw);
  if (!keys.success) {
    warnThrottled(label, new Error(keys.error.issues[0]?.path.join(".") || "(file)"));
    return null;
  }
  return { id: keys.data.id, ts: keys.data.ts ?? 0, meta: raw };
}

const countForm = z.number().int().nonnegative();

/** `file_count` and `src_bytes` of a snapshot's metadata, shown while a restore runs: 0 for what does not read (the counts gate nothing). */
export function readSnapshotCounts(raw: unknown): { files: number; bytes: number } {
  const keys = estDict(raw) ? raw : {};
  const files = countForm.safeParse(keys["file_count"]);
  const bytes = countForm.safeParse(keys["src_bytes"]);
  if (raw !== null && raw !== undefined && !(files.success && bytes.success))
    warnThrottled("snapshots: the counts of a snapshot do not read", new Error("counts"));
  return { files: files.success ? files.data : 0, bytes: bytes.success ? bytes.data : 0 };
}

/** The events of the creation stream that `snapshotBeforeImport` reads back: the finished snapshot or the failure. */
export const creationEventSchema = z.union([
  z.object({ event: z.literal("done"), snapshot: z.record(z.string(), z.unknown()) }),
  z.object({ event: z.literal("error"), message: z.string().nullish() }),
  z.object({ event: z.string() }),
]);
