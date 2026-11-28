// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/schema-parts.ts — parts shared by the core's provider, service and row schemas: nullable text and count fields, a lenient field, and the dotted path an error names, never a value. */
import { readOne } from "@elpis/common";
import type { Journal } from "@elpis/common";
import { z } from "zod";
import type { core } from "zod";

/** Text, or absent or `null`. */
export const nullishText = z.string().nullish();

/** A safe integer ≥ 0, or absent or `null`. */
export const nullishCount = z.int().nonnegative().nullish();

/** Dotted path of the first issue, following the first branch of each union. */
export function issuePath(issues: readonly core.$ZodIssue[]): string {
  const issue = issues[0];
  if (issue === undefined) return "";
  const here = issue.path.map(String);
  const nested = issue.code === "invalid_union" ? issue.errors[0] : undefined;
  const below = nested === undefined ? "" : issuePath(nested);
  return [...here, ...(below ? [below] : [])].join(".");
}

/** A field that only feeds a display, a log or a bound enforced elsewhere: absent or `null` is absent, a value `schema` reads is its result, any other value is absent (traced as `where`, to `logger` when given). */
export function lenient<S extends z.ZodType>(schema: S, where: string, logger?: Pick<Journal, "warn">) {
  return z
    .unknown()
    .transform((value): z.output<S> | undefined =>
      value === undefined || value === null
        ? undefined
        : (readOne(schema, value, where, logger) ?? undefined),
    )
    .optional();
}
