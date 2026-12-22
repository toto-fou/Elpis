// SPDX-License-Identifier: MIT
/** apps/core/src/memory/journal-schema.ts — one line of the memory journal (STORE: a JSONL file read line by line): the fields its readers use; `ts` is only forwarded as written. */
import { z } from "zod";

const optionalText = z
  .string()
  .nullish()
  .transform((v) => v ?? null);
const entryList = z
  .array(z.string())
  .nullish()
  .transform((v) => v ?? []);

/** A write the journal can name: a non-empty `op` token, the lists of entries before and after (absent or `null` mean none). */
export const journalRecordSchema = z.object({
  op: z.string().min(1),
  /** Not read: sent to the console as the file holds it. */
  ts: z.unknown().optional(),
  action: optionalText,
  store: optionalText,
  source: optionalText,
  title: optionalText,
  chat_id: optionalText,
  /** Commit of the project folder when the note was written. */
  commit: z.string().optional(),
  /** `before` and `after` hold only what the write changed. */
  delta: z.boolean().optional(),
  before: entryList,
  after: entryList,
});
export type JournalRecord = z.infer<typeof journalRecordSchema>;

/** The only field read from a line of an undo, whatever else the line holds. */
export const undoLinkSchema = z.object({ undo_of: z.string() });
