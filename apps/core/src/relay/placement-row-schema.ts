// SPDX-License-Identifier: MIT
/** apps/core/src/relay/placement-row-schema.ts — rows of `sandbox_placements` (STORE, both engines: text host ids, counts as numbers): a placement that does not read refuses the choice of a host, a count row that does not read is skipped with a trace. */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

/** The placement of an account holds a host id as text; one that does not read is neither "no placement" nor a host to replace. */
class PlacementUnreadable extends Error {
  constructor() {
    super("[relay] sandbox_placements.host_id cannot be read");
    this.name = "PlacementUnreadable";
  }
}

const placementRowSchema = z.object({ host_id: z.string() });

/** The host id of a placement row; throws `PlacementUnreadable` when the column is not text. */
export function parsePlacementRow(raw: unknown): string {
  const row = placementRowSchema.safeParse(raw);
  if (!row.success) throw new PlacementUnreadable();
  return row.data.host_id;
}

const hostCountRowSchema = z.object({ host_id: z.string(), n: z.number().int().nonnegative() });

/** One `[host id, accounts]` entry of the count query, or `null` (one throttled trace naming the table, never content) when the row does not read. */
export function parseHostCountRow(raw: unknown): [string, number] | null {
  const row = hostCountRowSchema.safeParse(raw);
  if (row.success) return [row.data.host_id, row.data.n];
  warnThrottled("[relay] sandbox_placements count row skipped", new Error("unexpected type"));
  return null;
}

const listedPlacementSchema = z.object({
  user_id: z.union([z.number().int(), z.bigint().transform(Number)]),
  host_id: z.string(),
  created_at: z.number(),
  updated_at: z.number(),
});

/** A row of the full placement listing, or `null` (one throttled trace naming the table, never content) when it does not read. */
export function parseListedPlacement(raw: unknown): z.output<typeof listedPlacementSchema> | null {
  const row = listedPlacementSchema.safeParse(raw);
  if (row.success) return row.data;
  warnThrottled("[relay] sandbox_placements listed row skipped", new Error("unexpected type"));
  return null;
}
