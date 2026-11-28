// SPDX-License-Identifier: MIT
/** packages/mcp/src/shared-server-row-schema.ts — a row of `mcp_shared_servers` as either database engine returns it: ids and flags as numbers, bigints or digit text (PostgreSQL), text columns as text or null. */
import { z } from "zod";

import type { Ligne } from "@elpis/db";

import { warnOnce } from "./stored-server-schema";

/** A whole number as a number, a big integer or ASCII digits (PostgreSQL hands 64-bit columns back as text). */
const wholeNumber = z
  .union([
    z.number(),
    z.bigint().transform(Number),
    z
      .string()
      .regex(/^-?[0-9]{1,15}$/u)
      .transform(Number),
  ])
  .refine(Number.isSafeInteger, { error: "expected a whole number" });

/** A text column; null or absent (a database not migrated yet) is the empty text. */
const textColumn = z.preprocess((v) => v ?? undefined, z.string().default(""));

const sharedServerRowSchema = z.object({
  id: wholeNumber,
  name: textColumn,
  type: textColumn,
  url: textColumn,
  command: textColumn,
  auth_mode: textColumn,
  auth_user: textColumn,
  auth_enc: textColumn,
  enabled: z.preprocess((v) => v ?? undefined, wholeNumber.default(0)).transform((n) => n !== 0),
});

export type SharedServerFields = z.output<typeof sharedServerRowSchema>;

/** The typed columns the readers use, and the stored row they came from (legacy readers and the public view copy other columns as stored). */
export interface SharedServerRow extends SharedServerFields {
  readonly raw: Ligne;
}

/** One stored row, or `null` (with a warning naming the row, never a value) when a column does not read: a library entry is never connected from half of its row, and a writer keeps the row it did not read. */
export function readSharedRow(raw: Ligne): SharedServerRow | null {
  const parsed = sharedServerRowSchema.safeParse(raw);
  if (parsed.success) return { ...parsed.data, raw };
  const id = Object.hasOwn(raw, "id") ? raw["id"] : undefined;
  const label =
    typeof id === "number" || typeof id === "bigint" || (typeof id === "string" && /^[0-9]{1,15}$/u.test(id))
      ? String(id)
      : "?";
  warnOnce(
    `mcp_shared_servers/${label} : row skipped — ${parsed.error.issues.map((i) => `${i.path.join("/")} : ${i.message}`).join("; ")}`,
  );
  return null;
}
