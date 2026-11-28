// SPDX-License-Identifier: MIT
/** packages/auth/src/account-rows-schema.ts — the rows of `tool_tokens` and `groups` as the database returns them on both engines (integers as number or bigint, reals as number). */
import { warnThrottled } from "@elpis/common";
import { z } from "zod";

/** An integer column: a safe integer as number or bigint. */
const dbInt = z.union([z.int(), z.bigint()]).transform(Number).pipe(z.int());

/** `tool_tokens` columns read for a token: expiry and last use are null when not set. */
export const tokenRowSchema = z.object({
  id: dbInt,
  user_id: dbInt,
  kind: z.string(),
  name: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  hint: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  families: z
    .string()
    .nullish()
    .transform((v) => (v ?? "").split(",").filter(Boolean)),
  created_at: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
  expires_at: z
    .number()
    .nullish()
    .transform((v) => v ?? null),
  last_used_at: z
    .number()
    .nullish()
    .transform((v) => v ?? null),
});
export type TokenRow = z.infer<typeof tokenRowSchema>;

/** A token row joined with its owner; a token without a named owner resolves to nobody. */
export const ownedTokenRowSchema = tokenRowSchema.extend({ username: z.string().min(1) });

const groupColumns = {
  id: dbInt,
  name: z.string(),
  description: z.string().nullable(),
  created_at: z.number(),
};
/** A group with its member count (`listGroups`). */
export const groupListRowSchema = z.object({ ...groupColumns, member_count: dbInt });
/** A group as `getGroup` returns it. */
export const groupRowSchema = z.object(groupColumns);

/** An account of the console list, with its groups joined as text. */
export const accountListRowSchema = z.object({
  id: dbInt,
  username: z.string(),
  is_admin: dbInt.nullable(),
  created_at: z.number(),
  avatar: z.string().nullable(),
  suspended_at: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
  suspended_by: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
  group_names: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  group_ids: z
    .string()
    .nullish()
    .transform((v) => (v ?? "").split(",").filter(Boolean).map(Number)),
  settings_json: z.unknown(),
});

/** Reads one row: `null` when it does not fit its schema, the path of the first problem traced and never a value. */
export function readRow<T>(schema: z.ZodType<T>, raw: unknown, what: string): T | null {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  warnThrottled(`[auth] ${what} row refused`, new Error(r.error.issues[0]?.path.join(".") ?? ""));
  return null;
}

/** Reads a list of rows: a row that does not fit is left out and traced, the others are kept. */
export function readRows<T>(schema: z.ZodType<T>, raw: readonly unknown[], what: string): T[] {
  return raw.flatMap((row) => {
    const r = readRow(schema, row, what);
    return r === null ? [] : [r];
  });
}
