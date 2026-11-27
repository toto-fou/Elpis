// SPDX-License-Identifier: MIT
/** apps/core/src/llm/providers/issue-path.ts — the dotted path a provider event error names, never a value. */
import type { core } from "zod";

/** Dotted path of the first issue, following the first branch of each union. */
export function issuePath(issues: readonly core.$ZodIssue[]): string {
  const issue = issues[0];
  if (issue === undefined) return "";
  const here = issue.path.map(String);
  const nested = issue.code === "invalid_union" ? issue.errors[0] : undefined;
  const below = nested === undefined ? "" : issuePath(nested);
  return [...here, ...(below ? [below] : [])].join(".");
}
