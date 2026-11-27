// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/ruff-schema.ts — the diagnostics `ruff check --output-format json` prints: relayed to the editor one by one, an entry that does not fit is skipped. */
import { z } from "zod";

import { warnThrottled } from "@elpis/common";

const position = z.object({ row: z.number().int(), column: z.number().int() });

/** `code` is null for a syntax error; `end_location` is read when ruff gives it. */
const ruffDiagnosticSchema = z.object({
  code: z.string().nullish(),
  message: z.string(),
  location: position,
  end_location: position.optional(),
});
export type RuffDiagnostic = z.infer<typeof ruffDiagnosticSchema>;

/** The entries of ruff's list that fit; each one that does not is skipped with one throttled warning naming the first bad key path (never a value). */
export function parseRuffDiagnostics(items: readonly unknown[]): RuffDiagnostic[] {
  const kept: RuffDiagnostic[] = [];
  for (const item of items) {
    const r = ruffDiagnosticSchema.safeParse(item);
    if (r.success) kept.push(r.data);
    else
      warnThrottled(
        "[files] ruff diagnostic skipped",
        new Error(r.error.issues[0]?.path.join(".") || "(entry)"),
      );
  }
  return kept;
}
