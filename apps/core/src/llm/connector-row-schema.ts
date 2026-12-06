// SPDX-License-Identifier: MIT
/** apps/core/src/llm/connector-row-schema.ts — the rows of `llm_connectors` as the code reads them, on both engines (STORE): `null` is unset; another form that does not read keeps the value the views gave it, traced once a minute with the column name, never the value; the key of a view stays with `lireCle`. */
import { warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { z } from "zod";

import { parseId } from "./identifiers";

/** Columns of every view, in their order: a row without one of them comes from a database without its migrations. */
const PUBLIC_COLUMNS = [
  "id",
  "owner_user_id",
  "scope",
  "provider_type",
  "wire",
  "label",
  "base_url",
  "default_model",
  "models_json",
  "enabled",
  "key_scheme",
  "created_at",
  "updated_at",
  "last_used",
] as const;

const identifier = z.unknown().transform((v, ctx) => {
  const n = parseId(v);
  if (n !== null) return n;
  ctx.addIssue({ code: "custom", message: "expected an identifier", input: v });
  return z.NEVER;
});
const text = z.string();
const instant = z.number().refine(Number.isFinite);
/** A 0/1 column: set when it is not 0. */
const flag = z
  .union([z.boolean(), z.number().refine(Number.isFinite), z.bigint()])
  .transform((v) => v === true || (typeof v === "number" && v !== 0) || (typeof v === "bigint" && v !== 0n));

/** A column read with `schema`; `null` is `unset`; another form that does not read gives `unset` too, traced. */
function column<T, U>(name: string, schema: z.ZodType<T>, unset: U): z.ZodType<T | U> {
  return z.unknown().transform((v): T | U => {
    if (v === null) return unset;
    const read = schema.safeParse(v);
    if (read.success) return read.data;
    warnThrottled(`[llm] llm_connectors.${name} unreadable`, "value of an unset column used");
    return unset;
  });
}

/** A capacity column (migration 0019): absent, `null` or 0 is automatic discovery (`null`), a whole number above 0 is the limit. */
function limit(name: string): z.ZodType<number | null> {
  return z
    .unknown()
    .transform((v) => {
      if (v === null) return null;
      const n = parseId(v);
      if (n === null) warnThrottled(`[llm] llm_connectors.${name} unreadable`, "automatic discovery used");
      return n !== null && n > 0 ? n : null;
    })
    .default(null);
}

const limitsSchema = z.object({
  context_window: limit("context_window"),
  max_models: limit("max_models"),
  max_concurrency: limit("max_concurrency"),
});

const connectorRowSchema = z.object({
  id: identifier,
  owner_user_id: column("owner_user_id", identifier, null),
  scope: column("scope", text, ""),
  provider_type: column("provider_type", text, ""),
  wire: column("wire", text, ""),
  label: column("label", text, ""),
  base_url: column("base_url", text, ""),
  default_model: column("default_model", text, ""),
  models_json: column("models_json", text, ""),
  enabled: column("enabled", flag, false),
  key_scheme: column("key_scheme", text, ""),
  created_at: column("created_at", instant, null),
  updated_at: column("updated_at", instant, null),
  last_used: column("last_used", instant, null),
  ...limitsSchema.shape,
});

/** A connector row: the public columns in the order of the views, then the capacity limits. */
export type ConnectorRow = z.output<typeof connectorRowSchema>;

/** The capacity limits of a row. */
export function readLimits(row: Dict): z.output<typeof limitsSchema> {
  return limitsSchema.parse(row);
}

/** The columns of a row; `null` (traced) for a row whose id does not read, which no writer makes: the id is the primary key. */
export function readConnectorRow(row: Dict): ConnectorRow | null {
  for (const k of PUBLIC_COLUMNS)
    if (!Object.hasOwn(row, k)) throw new Error(`connector row has no column ${k}`);
  const read = connectorRowSchema.safeParse(row);
  if (read.success) return read.data;
  warnThrottled("[llm] llm_connectors row skipped", new Error("unreadable id"));
  return null;
}

const linkSchema = z.object({
  id: identifier,
  scope: text,
  owner_user_id: identifier.nullable(),
  provider_type: column("provider_type", text, null),
  secret_id: identifier.nullable(),
});

/** What writing or deleting the key reads of a connector. */
export type ConnectorLink = z.output<typeof linkSchema>;

/** The key link of a row; `null` (traced) when its id, scope, owner or secret does not read: no key is written or deleted for it. */
export function readConnectorLink(row: Dict): ConnectorLink | null {
  const read = linkSchema.safeParse(row);
  if (read.success) return read.data;
  warnThrottled("[llm] llm_connectors key link unreadable", new Error("connector left untouched"));
  return null;
}
