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

/** A snapshot's metadata as read from its file, or `null` (traced, never the content) when it holds no readable id or date. */
export function readSnapshotMeta(raw: unknown): SnapshotMeta | null {
  if (!estDict(raw)) {
    warnThrottled("snapshots: a metadata file was skipped", new Error("not an object"));
    return null;
  }
  const keys = identityKeys.safeParse(raw);
  if (!keys.success) {
    warnThrottled(
      "snapshots: a metadata file was skipped",
      new Error(keys.error.issues[0]?.path.join(".") || "(file)"),
    );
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

/** A count the agent reports: absent or null is 0; a long integer reads as its number. */
const reportedCount = z
  .union([z.number().int().nonnegative(), z.bigint().nonnegative().transform(Number)])
  .nullish()
  .transform((v) => v ?? 0);

/** The plan of an archive (`start` frame) and its end report. */
export const archiveCountsSchema = z.object({ files: reportedCount, bytes: reportedCount });

/** A progress frame of an archive: what is done and the file being read. */
export const archiveProgressSchema = archiveCountsSchema.extend({
  current: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
});

/** The report of an extraction: files and bytes written, conflicts and the first conflicting paths. */
export const extractionReportSchema = archiveCountsSchema.extend({
  conflicts: reportedCount,
  conflict_paths: z
    .unknown()
    .optional()
    .transform((v) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : [])),
});

/** The events of the creation stream that `creerSnapshot` reads back: the finished snapshot or the failure. */
export const creationEventSchema = z.union([
  z.object({ event: z.literal("done"), snapshot: z.record(z.string(), z.unknown()) }),
  z.object({ event: z.literal("error"), message: z.string().nullish() }),
  z.object({ event: z.string() }),
]);
