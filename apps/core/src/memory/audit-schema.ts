// SPDX-License-Identifier: MIT
/** apps/core/src/memory/audit-schema.ts — one line of `.audit.jsonl` (STORE, read line by line): the fields the summary counts; the line itself is sent on as written. */
import { z } from "zod";

export const auditLineSchema = z.object({
  action: z.string().nullish(),
  /** JSON booleans, and 0 or 1 as older writers stored them. */
  ok: z
    .union([z.boolean(), z.literal(0), z.literal(1)])
    .nullish()
    .transform((v) => v === true || v === 1),
  error_code: z.string().nullish(),
  error: z.string().nullish(),
});
