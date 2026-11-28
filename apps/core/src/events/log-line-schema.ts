// SPDX-License-Identifier: MIT
/** apps/core/src/events/log-line-schema.ts — one line of the shared journal as the staff relay reads it (RELAYED: any process of ours writes the file): the fields that make up the console text and whether the line is live; the other fields are forwarded as written. */
import { z } from "zod";

const optionalText = z.string().nullish();

export const staffLogLineSchema = z.object({
  /** Absent means live, `null` and 0 mean forensic only; JSON booleans and 0 or 1 are the written forms. */
  live: z
    .union([z.boolean(), z.literal(0), z.literal(1)])
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? true : v === true || v === 1)),
  service: optionalText,
  category: optionalText,
  message: optionalText,
});
