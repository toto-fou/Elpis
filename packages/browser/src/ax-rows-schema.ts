// SPDX-License-Identifier: MIT
/** packages/browser/src/ax-rows-schema.ts — columns of the AX tables as `@elpis/db` returns them on both engines (STORE): whole numbers are JS numbers (SQLite INTEGER; PostgreSQL BIGINT, which the driver turns into a number unless it is out of the safe range, where the row is refused), flags are 0 or 1 (a PostgreSQL boolean arrives as 1 or 0), REAL is a number or null. */
import { z } from "zod";

import { warnIssues } from "./trace";

const entier = z.number().int();
const indicateur = z.union([z.literal(0), z.literal(1)]).transform((v) => v === 1);

export const axNodeRowSchema = z.object({
  id: entier,
  path: z.string(),
  parent_id: entier.nullable(),
  node_type: z.string(),
  region_tag: z.string().nullable(),
  role: z.string(),
  name: z.string(),
  node_key: z.string(),
  verified_count: entier,
  last_ok: z.number().nullable(),
  stale: indicateur,
});

export const axSearchRowSchema = z.object({
  id: entier,
  path: z.string(),
  role: z.string(),
  name: z.string(),
  region_tag: z.string().nullable(),
  verified_count: entier,
  stale: indicateur,
});

export const axEdgeRowSchema = z.object({
  from_path: z.string(),
  to_path: z.string(),
  action_node_id: entier,
  verified_count: entier,
  action_role: z.string(),
  action_name: z.string(),
  action_stale: indicateur,
});

export const axSelectorRowSchema = z.object({
  strategy: z.string(),
  value: z.string(),
  success_count: entier,
  failure_count: entier,
});

/** `COALESCE(SUM(…), 0) AS v`. */
export const axSumSchema = z.object({ v: entier });
/** `COUNT(*) AS n`. */
export const axNodeCountSchema = z.object({ n: entier });

/** The rows that match `schema`; a row that does not is skipped with a warning naming the columns (never the values). */
export function parseRows<S extends z.ZodType>(
  schema: S,
  rows: readonly unknown[],
  label: string,
): z.output<S>[] {
  const out: z.output<S>[] = [];
  for (const row of rows) {
    const r = schema.safeParse(row);
    if (r.success) out.push(r.data);
    else warnIssues(label, r.error);
  }
  return out;
}
