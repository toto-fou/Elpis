// SPDX-License-Identifier: MIT
/** apps/core/src/images/rows-schema.ts — the rows of `generated_images` as the code reads them, on both database engines (STORE): a row that does not read is skipped with one throttled warning and is never repaired, rewritten or deleted for that; `params_json` is read apart, its seed and revised prompt being all the code uses of it. */
import { z } from "zod";

import { parseStoredJson } from "@elpis/common";

import { lenient, traceUnreadable } from "./lenient-schema";

/** A whole count or measure: both engines give numbers for int and real columns. */
const count = z.number().refine(Number.isFinite);

const textOrNothing = z
  .string()
  .nullish()
  .transform((v) => v ?? "");

/** Every column the code reads of a stored image (`COLONNES`). */
const storedImageSchema = z.object({
  id: z.string(),
  chat_id: z
    .string()
    .nullish()
    .transform((v) => (v === undefined || v === "" ? null : v)),
  prompt: textOrNothing,
  params_json: textOrNothing,
  model: textOrNothing,
  mime: z.string(),
  width: count,
  height: count,
  rel_path: z.string(),
  thumb_rel_path: textOrNothing,
  created_at: count,
});

export type StoredImage = z.output<typeof storedImageSchema>;

/** The columns a retention sweep or a deletion needs of a row. */
const staleRowSchema = z.object({
  id: z.string(),
  rel_path: z.string(),
  thumb_rel_path: textOrNothing,
});

export type StaleRow = z.output<typeof staleRowSchema>;

const timingRowSchema = z.object({ duration_s: count, megapixels: count });

export type TimingRow = z.output<typeof timingRowSchema>;

const pathsRowSchema = z.object({ rel_path: z.unknown().optional(), thumb_rel_path: z.unknown().optional() });

/** The file paths the rows hold, each column read on its own: a file that a row names is never taken for an orphan, whatever else in the row cannot be read. */
export function readKnownPaths(rows: readonly unknown[]): string[] {
  return readRows(pathsRowSchema, rows, "generated_images path row").flatMap((r) =>
    [r.rel_path, r.thumb_rel_path].filter((p): p is string => typeof p === "string" && p !== ""),
  );
}

const idRowSchema = z.object({ id: count });
const userIdRowSchema = z.object({ user_id: count });
const countRowSchema = z.object({ n: count });

/** Reads the rows one by one: a row that does not read is left out, traced by its column and never by its content. */
function readRows<S extends z.ZodType>(schema: S, rows: readonly unknown[], label: string): z.output<S>[] {
  const out: z.output<S>[] = [];
  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (parsed.success) out.push(parsed.data);
    else traceUnreadable(label, parsed.error);
  }
  return out;
}

export const readImageRows = (rows: readonly unknown[]): StoredImage[] =>
  readRows(storedImageSchema, rows, "generated_images row");
export const readStaleRows = (rows: readonly unknown[]): StaleRow[] =>
  readRows(staleRowSchema, rows, "generated_images stale row");
export const readTimingRows = (rows: readonly unknown[]): TimingRow[] =>
  readRows(timingRowSchema, rows, "generated_images timing row");
/** The ids of the rows; a row without a readable id throws, since an account folder would otherwise be taken for a deleted account's. */
export const readIdRows = (rows: readonly unknown[]): number[] => rows.map((r) => idRowSchema.parse(r).id);
export const readUserIdRows = (rows: readonly unknown[]): number[] =>
  readRows(userIdRowSchema, rows, "generated_images user row").map((r) => r.user_id);

const cursorSchema = z.object({ created_at: count });

/** The `created_at` of a row, which the next page of a gallery starts from; `null` when the row holds none (traced). */
export function readCursor(row: unknown): number | null {
  const parsed = cursorSchema.safeParse(row);
  if (parsed.success) return parsed.data.created_at;
  traceUnreadable("generated_images cursor", parsed.error);
  return null;
}

/** The count a `SELECT COUNT(*) AS n` returns; anything else is a broken query, not a value to default. */
export function readCount(row: unknown): number {
  return countRowSchema.parse(row).n;
}

const paramsSchema = z.object({
  seed: lenient(z.number().int(), "image params seed"),
  revised_prompt: lenient(z.string(), "image params revised_prompt"),
});

export type StoredParams = { seed: number | null; revisedPrompt: string };

/** What a row's `params_json` says of its seed and revised prompt; text that is not a JSON object has neither. */
export function readParams(text: string): StoredParams {
  let decoded: unknown = {};
  if (text !== "")
    try {
      decoded = parseStoredJson(text);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      traceUnreadable("image params_json");
    }
  const parsed = paramsSchema.safeParse(decoded);
  if (!parsed.success) {
    traceUnreadable("image params_json", parsed.error);
    return { seed: null, revisedPrompt: "" };
  }
  return { seed: parsed.data.seed ?? null, revisedPrompt: parsed.data.revised_prompt ?? "" };
}
