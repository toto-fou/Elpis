// SPDX-License-Identifier: MIT
/** apps/core/src/ops/work-reply-schema.ts — what the tool host of an account's sandbox says about its /work (entries, summary, upload verdict): names and sizes come from a filesystem user code can rewrite, so each entry and each skipped note is read on its own and a bad one is left out, never failing the whole backup or restore. */
import { estDict, warnThrottled } from "@elpis/common";
import { z } from "zod";

/** A JSON number as the decoder gives it: a finite number, or a bigint above 2^53 (nanosecond times). */
const finite = z.union([z.number().refine(Number.isFinite), z.bigint().transform(Number)]);

/** One /work file announced by the host: its path under /work, size in bytes, mtime in nanoseconds and mode bits. */
const workEntrySchema = z.object({
  entry: z.string().min(1),
  size: finite.refine((n) => n >= 0),
  mtime_ns: finite,
  mode: finite,
});

type WorkEntry = z.output<typeof workEntrySchema>;

/** The entry a frame announces, `null` (traced once a minute, without the path) when it does not read. */
export function readWorkEntry(frame: unknown): WorkEntry | null {
  const parsed = workEntrySchema.safeParse(frame);
  if (parsed.success) return parsed.data;
  warnThrottled("[backup] unreadable /work entry skipped", new Error("work entry does not read"));
  return null;
}

const count = z
  .unknown()
  .transform((v) => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : 0));

const skippedNote = z.object({ path: z.string(), error: z.string() });

interface WorkSummary {
  /** `path — error` of each file the host could not read. */
  readonly skipped: readonly { readonly path: string; readonly error: string }[];
  /** Entries the host left out in total, notes included. */
  readonly omitted: number;
  readonly truncated: boolean;
  /** Notes that did not read (left out of `skipped`). */
  readonly unreadableNotes: number;
}

/** The host's summary frame; a note that does not read is left out (traced), the other fields default to nothing omitted. */
export function readWorkSummary(fin: unknown): WorkSummary {
  const raw = estDict(fin) ? fin : {};
  const notes = Array.isArray(raw["skipped"]) ? raw["skipped"] : [];
  const skipped: { path: string; error: string }[] = [];
  let unreadableNotes = 0;
  for (const note of notes) {
    const parsed = skippedNote.safeParse(note);
    if (parsed.success) skipped.push(parsed.data);
    else {
      unreadableNotes++;
      warnThrottled(
        "[backup] unreadable /work skipped note left out",
        new Error("skipped note does not read"),
      );
    }
  }
  return {
    skipped,
    omitted: count.parse(raw["omitted"]),
    truncated: raw["truncated"] === true,
    unreadableNotes,
  };
}

/** The verdict of the host on one uploaded file: `ok` only when it says so, `code` and `status` otherwise. */
interface UploadReply {
  readonly ok: boolean;
  readonly code: string;
  readonly status: number;
}

export function readUploadReply(d: unknown): UploadReply {
  const raw = estDict(d) ? d : {};
  const status = raw["status"];
  return {
    ok: raw["ok"] === true,
    code: typeof raw["code"] === "string" ? raw["code"] : "",
    status: typeof status === "number" && Number.isSafeInteger(status) && status >= 0 ? status : 0,
  };
}

/** The `error` and `message` of a stream error frame, each read on its own. */
export function readStreamError(frame: Record<string, unknown>): { code: string; message: string } {
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  return { code: text(frame["error"]), message: text(frame["message"]) };
}
