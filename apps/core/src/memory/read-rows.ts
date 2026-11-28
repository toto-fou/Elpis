// SPDX-License-Identifier: MIT
/** apps/core/src/memory/read-rows.ts — stored rows and lines read one by one: the bad one is skipped and traced, the others are served. */
import { warnThrottled } from "@elpis/common";
import type { z } from "zod";

/** The rows that match `schema`; one that does not is skipped with one throttled warning naming the label and the field (never a value). */
export function readRows<S extends z.ZodType>(
  schema: S,
  rows: readonly unknown[],
  label: string,
): z.output<S>[] {
  const out: z.output<S>[] = [];
  for (const row of rows) {
    const r = schema.safeParse(row);
    if (r.success) out.push(r.data);
    else
      warnThrottled(
        label,
        new Error(`row skipped, unreadable at ${r.error.issues[0]?.path.join(".") ?? "?"}`),
      );
  }
  return out;
}
