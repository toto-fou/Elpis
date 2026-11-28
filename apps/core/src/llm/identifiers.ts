// SPDX-License-Identifier: MIT
/** apps/core/src/llm/identifiers.ts — numeric identifiers (accounts, connectors, groups) as sessions, rows and requests give them: a non-negative safe integer, a driver bigint, or bare ASCII digits. */
import { integerFromText } from "@elpis/common";
import { z } from "zod";

const identifierSchema = z.union([
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  z
    .bigint()
    .nonnegative()
    .transform((n) => Number(n))
    .pipe(z.number().max(Number.MAX_SAFE_INTEGER)),
  z.string().transform((t, ctx) => {
    const n = integerFromText(t, { trim: false, sign: "none" });
    if (n !== undefined) return n;
    ctx.addIssue({ code: "custom", message: "expected digits", input: t });
    return z.NEVER;
  }),
]);

/** The identifier `value` holds, `null` when it holds none (anything else, a negative or a fractional number, text with a sign, a boolean). */
export function parseId(value: unknown): number | null {
  const parsed = identifierSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
