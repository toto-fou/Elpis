// SPDX-License-Identifier: MIT
/** packages/browser/src/ax-rows-schema.ts — columns of the AX tables as `@elpis/db` returns them on both engines (STORE): whole numbers are JS numbers (SQLite INTEGER; PostgreSQL BIGINT, which the driver turns into a number unless it is out of the safe range, where the row is refused), flags are 0 or 1 (a PostgreSQL boolean arrives as 1 or 0), REAL is a number or null. */
import { z } from "zod";

const whole = z.number().int();
const flag = z.union([z.literal(0), z.literal(1)]).transform((v) => v === 1);

export const axNodeRowSchema = z.object({
  id: whole,
  path: z.string(),
  parent_id: whole.nullable(),
  node_type: z.string(),
  region_tag: z.string().nullable(),
  role: z.string(),
  name: z.string(),
  node_key: z.string(),
  verified_count: whole,
  last_ok: z.number().nullable(),
  stale: flag,
});

export const axSearchRowSchema = axNodeRowSchema.pick({
  id: true,
  path: true,
  role: true,
  name: true,
  region_tag: true,
  verified_count: true,
  stale: true,
});

export const axEdgeRowSchema = z.object({
  from_path: z.string(),
  to_path: z.string(),
  action_node_id: whole,
  verified_count: whole,
  action_role: z.string(),
  action_name: z.string(),
  action_stale: flag,
});

export const axSelectorRowSchema = z.object({
  strategy: z.string(),
  value: z.string(),
  success_count: whole,
  failure_count: whole,
});

/** `COALESCE(SUM(…), 0) AS v`. */
export const axSumSchema = z.object({ v: whole });
/** `COUNT(*) AS n`. */
export const axNodeCountSchema = z.object({ n: whole });
