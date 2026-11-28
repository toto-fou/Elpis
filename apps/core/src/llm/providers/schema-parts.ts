// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/schema-parts.ts — parts shared by the provider stream schemas: nullable text and count fields, and the dotted path an error names, never a value. */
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
