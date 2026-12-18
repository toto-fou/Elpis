// SPDX-License-Identifier: MIT
/** apps/core/src/images/rows-schema.ts — the rows of `generated_images` as the code reads them, on both database engines (STORE): a row that does not read is skipped with one throttled warning and is never repaired, rewritten or deleted for that; `params_json` is read apart, its seed, revised prompt, earlier requests, playing time and start image being all the code uses of it. */
import { imageSourceSchema } from "@elpis/contracts";
import { z } from "zod";

import { parseStoredJson, readEach, readOne, warnThrottled } from "@elpis/common";

import { lenient } from "../llm/providers/schema-parts";

/** A whole count or measure: both engines give numbers for int and real columns. */
const count = z.number().refine(Number.isFinite);

const textOrNothing = z
  .string()
  .nullish()
  .transform((v) => v ?? "");

const textOrNull = z
  .string()
  .nullish()
  .transform((v) => (v === undefined || v === "" ? null : v));

/** Every column the code reads of a stored image (`COLONNES`); `pending` is 0 or 1 in the table. */
const storedImageSchema = z.object({
  id: z.string(),
  chat_id: textOrNull,
  prompt: textOrNothing,
  params_json: textOrNothing,
  model: textOrNothing,
  mime: z.string(),
  width: count,
  height: count,
  rel_path: z.string(),
  thumb_rel_path: textOrNothing,
  created_at: count,
  parent_id: textOrNull,
  source: imageSourceSchema,
  pending: count.transform((v) => v !== 0),
});

export type StoredImage = z.output<typeof storedImageSchema>;

/** A row of the gallery: a stored image and the count of its saved versions. */
const galleryRowSchema = storedImageSchema.extend({ versions: count });

type GalleryRow = z.output<typeof galleryRowSchema>;

/** The columns a retention sweep or a deletion needs of a row (`parent_id` null when the query does not select it). */
const staleRowSchema = z.object({
  id: z.string(),
  rel_path: z.string(),
  thumb_rel_path: textOrNothing,
  parent_id: textOrNull,
});

export type StaleRow = z.output<typeof staleRowSchema>;

/** An original and how many saved versions it has, oldest first, as the retention reads them. */
const groupRowSchema = z.object({ id: z.string(), versions: count });

type GroupRow = z.output<typeof groupRowSchema>;

const timingRowSchema = z.object({ duration_s: count, megapixels: count });

type TimingRow = z.output<typeof timingRowSchema>;

const pathsRowSchema = z.object({ rel_path: z.unknown().optional(), thumb_rel_path: z.unknown().optional() });

/** The file paths the rows hold, each column read on its own: a file that a row names is never taken for an orphan, whatever else in the row cannot be read. */
export function readKnownPaths(rows: readonly unknown[]): string[] {
  return readEach(pathsRowSchema, rows, "[images] generated_images path row").flatMap((r) =>
    [r.rel_path, r.thumb_rel_path].filter((p): p is string => typeof p === "string" && p !== ""),
  );
}

const idRowSchema = z.object({ id: count });
const userIdRowSchema = z.object({ user_id: count });
const countRowSchema = z.object({ n: count });

export const readImageRows = (rows: readonly unknown[]): StoredImage[] =>
  readEach(storedImageSchema, rows, "[images] generated_images row");
export const readGalleryRows = (rows: readonly unknown[]): GalleryRow[] =>
  readEach(galleryRowSchema, rows, "[images] generated_images gallery row");
export const readStaleRows = (rows: readonly unknown[]): StaleRow[] =>
  readEach(staleRowSchema, rows, "[images] generated_images stale row");
export const readGroupRows = (rows: readonly unknown[]): GroupRow[] =>
  readEach(groupRowSchema, rows, "[images] generated_images group row");
export const readTimingRows = (rows: readonly unknown[]): TimingRow[] =>
  readEach(timingRowSchema, rows, "[images] generated_images timing row");
/** The ids of the rows; a row without a readable id throws, since an account folder would otherwise be taken for a deleted account's. */
export const readIdRows = (rows: readonly unknown[]): number[] => rows.map((r) => idRowSchema.parse(r).id);
export const readUserIdRows = (rows: readonly unknown[]): number[] =>
  readEach(userIdRowSchema, rows, "[images] generated_images user row").map((r) => r.user_id);

const cursorSchema = z.object({ created_at: count });

/** The `created_at` of a row, which the next page of a gallery starts from; `null` when the row holds none (traced). */
export function readCursor(row: unknown): number | null {
  return readOne(cursorSchema, row, "[images] generated_images cursor")?.created_at ?? null;
}

/** The count a `SELECT COUNT(*) AS n` returns; anything else is a broken query, not a value to default. */
export function readCount(row: unknown): number {
  return countRowSchema.parse(row).n;
}

const paramsSchema = z.object({
  seed: lenient(z.number().int(), "[images] image params seed"),
  revised_prompt: lenient(z.string(), "[images] image params revised_prompt"),
  requests: lenient(z.array(z.string()), "[images] image params requests"),
  seconds: lenient(count, "[images] image params seconds"),
  start_image: lenient(z.string(), "[images] image params start_image"),
});

type StoredParams = {
  seed: number | null;
  revisedPrompt: string;
  requests: string[];
  /** Playing time of a video. */
  seconds: number | null;
  /** The image a video starts from. */
  startImage: string | null;
};

/** What a row's `params_json` says of its seed, revised prompt, requests, playing time and start image; text that is not a JSON object has none. */
export function readParams(text: string): StoredParams {
  let decoded: unknown = {};
  if (text !== "")
    try {
      decoded = parseStoredJson(text);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      warnThrottled("[images] image params_json", new Error("unreadable: not JSON"));
    }
  const parsed = readOne(paramsSchema, decoded, "[images] image params_json");
  if (parsed === null)
    return { seed: null, revisedPrompt: "", requests: [], seconds: null, startImage: null };
  return {
    seed: parsed.seed ?? null,
    revisedPrompt: parsed.revised_prompt ?? "",
    requests: parsed.requests ?? [],
    seconds: parsed.seconds ?? null,
    startImage: parsed.start_image ?? null,
  };
}
