// SPDX-License-Identifier: MIT
/** apps/core/src/memory/session-rows-schema.ts — columns of `session_messages` and `chats` as `@elpis/db` returns them on both engines (STORE): whole numbers are JS numbers, text columns are strings, `ts` is a REAL number. */
import { z } from "zod";

const whole = z.number().int();

/** Row of the full-text and fallback searches that return whole messages (a `rank_score` column, when selected, is not read). */
export const sessionMessageRowSchema = z.object({
  app: z.string(),
  session_id: z.string(),
  scope_key: z.string(),
  role: z.string(),
  content: z.string(),
  ts: z.number(),
});

/** Row of the snippet search (`snip` is the extract the engine built). */
export const snippetRowSchema = z.object({
  id: whole,
  app: z.string(),
  session_id: z.string(),
  role: z.string(),
  ts: z.number(),
  snip: z.string(),
});

/** Row of the snippet fallback and of a passage read by reference. */
export const passageRowSchema = z.object({
  id: whole,
  app: z.string(),
  session_id: z.string(),
  role: z.string(),
  content: z.string(),
  ts: z.number(),
});

export type PassageRow = z.infer<typeof passageRowSchema>;

/** `SELECT id, title FROM chats`: a missing title reads as empty. */
export const chatTitleRowSchema = z.object({
  id: z.string(),
  title: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
});

/** `SELECT title FROM chats WHERE …`. */
export const titleOnlySchema = chatTitleRowSchema.pick({ title: true });
