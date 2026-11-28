// SPDX-License-Identifier: MIT
/** apps/core/src/git/connector-row-schema.ts — one row of `git_connectors` (STORE, both database engines: integers as number or bigint, nullable columns as null). A row whose identity, scope or vault reference cannot be read is skipped with a trace naming the table and the columns, never content; a date that cannot be read reads as absent. The vault reference is only read, never repaired or dropped. */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

/** An integer column: a number, or a bigint that is a safe integer (a larger one would read as another account). */
const INTEGER = z
  .union([
    z.int(),
    z.bigint().refine((n) => n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER)),
  ])
  .transform(Number);

/** A date column (seconds): a finite number or bigint; any other stored value reads as absent and is traced. */
const DATE = z
  .unknown()
  .optional()
  .transform((v): number | null => {
    if (v === undefined || v === null) return null;
    if (typeof v === "bigint") return Number(v);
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

/** The account a stored row describes, or `null` (one throttled trace naming the table and the unreadable columns) when it cannot be read. */
export function parseConnectorRow(raw: unknown): ConnectorRow | null {
  const r = connectorRowSchema.safeParse(raw);
  if (r.success) return r.data;
  const columns = [...new Set(r.error.issues.map((i) => String(i.path[0] ?? "(row)")))].sort().join(",");
  warnThrottled(
    `[git] git_connectors row skipped, unreadable column(s) ${columns}`,
    new Error("unexpected type"),
  );
  return null;
}
