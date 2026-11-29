// SPDX-License-Identifier: MIT
/** apps/core/src/git/connector-row-schema.ts — one row of `git_connectors` (STORE, both database engines: integers and dates as numbers, nullable columns as null). A row whose identity, scope or vault reference cannot be read is skipped with a trace naming the table and the columns, never content; a date that cannot be read reads as absent. The vault reference is only read, never repaired or dropped. */
import { readEach, readOne, warnThrottled } from "@elpis/common";
import { z } from "zod";

/** An integer column: both drivers return a number (a value beyond the safe range is refused). */
const INTEGER = z.number().int();

/** A date column (seconds): a finite number; any other stored value reads as absent and is traced. */
const DATE = z
  .unknown()
  .optional()
  .transform((v): number | null => {
    if (v === undefined || v === null) return null;
    if (typeof v === "number" && Number.isFinite(v)) return v;
    warnThrottled(
      "[git] git_connectors date unreadable (column created_at, updated_at or last_used)",
      new Error("unexpected type"),
    );
    return null;
  });

const connectorRowSchema = z.object({
  id: INTEGER,
  owner_user_id: INTEGER,
  provider_type: z.string(),
  host: z.string(),
  /** `null`: an account without scope (inactive); `""`: the whole host. */
  path: z.string().nullable(),
  api_base: z.string(),
  label: z.string(),
  username: z.string(),
  token_enc: z.string(),
  token_scheme: z.string(),
  /** The secret of the vault that holds the token; `null` when the account has none. */
  secret_id: INTEGER.nullable(),
  created_at: DATE,
  updated_at: DATE,
  last_used: DATE,
});
export type ConnectorRow = z.infer<typeof connectorRowSchema>;

const ROW_SKIPPED = "[git] git_connectors row skipped";

/** The account a stored row describes, or `null` (one throttled trace naming the table and the unreadable columns) when it cannot be read. */
export function parseConnectorRow(raw: unknown): ConnectorRow | null {
  return readOne(connectorRowSchema, raw, ROW_SKIPPED);
}

/** The accounts of the rows that read, in order; each other row is skipped with the same trace. */
export function parseConnectorRows(rows: readonly unknown[]): ConnectorRow[] {
  return readEach(connectorRowSchema, rows, ROW_SKIPPED);
}
