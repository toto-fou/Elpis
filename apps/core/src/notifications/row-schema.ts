// SPDX-License-Identifier: MIT
/** apps/core/src/notifications/row-schema.ts — columns of `notifications` as `@elpis/db` returns them on both engines (STORE): whole numbers are JS numbers, `ref_id` is a number or text (PostgreSQL keeps it as text, SQLite as it was written), instants are REAL numbers. */
import { warnThrottled, integerFromText } from "@elpis/common";
import { z } from "zod";

const whole = z.number().int();

export const notificationRowSchema = z.object({
  id: whole,
  kind: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  ref_type: z.string().nullable(),
  ref_id: z
    .union([z.number(), z.string()])
    .nullable()
    // Text that holds a whole number (what SQLite's integer affinity turns into a number) reads as that safe integer.
    .transform((v) => {
      if (typeof v !== "string") return v;
      return integerFromText(v, { trim: false, sign: "minus" }) ?? v;
    }),
  read_at: z.number().nullable(),
  created_at: z.number(),
});
export type NotificationRow = z.infer<typeof notificationRowSchema>;

/** `SELECT created_at FROM notifications …` of a cursor row. */
export const cursorRowSchema = z.object({ created_at: z.number() });

/** `SELECT COUNT(*) AS n`: a number, or a bigint on PostgreSQL. */
export const countRowSchema = z.object({ n: z.union([z.number(), z.bigint()]).transform(Number) });

/** The rows that match `schema`; one that does not is skipped with one throttled warning naming the field (never a value). */
export function readRows<S extends z.ZodType>(schema: S, rows: readonly unknown[]): z.output<S>[] {
  const out: z.output<S>[] = [];
  for (const row of rows) {
    const r = schema.safeParse(row);
    if (r.success) out.push(r.data);
    else
      warnThrottled(
        "[notifications] row",
        new Error(`row skipped, unreadable at ${r.error.issues[0]?.path.join(".") ?? "?"}`),
      );
  }
  return out;
}
