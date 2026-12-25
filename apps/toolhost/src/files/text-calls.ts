// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/text-calls.ts — work of the tools on one text, in place or in the calculation thread. */
import { listerSymboles, outline, resumer, trouverDefinition, trouverReferences } from "../mcp/fs/code";
import { appliquerEdition } from "../mcp/fs/edition";
import type { Edit } from "../mcp/fs/fs-arguments-schema";
import { faireDiff, statsDiff } from "../mcp/fs/texte";

/** Work of the tools on one text, run here when the text is long. */
export const TEXT_CALLS = {
  outline: (text: string, language: string, depth: number) => {
    const items = outline(text, language, depth);
    // Only these two languages read the depth; the summary counts three levels.
    const isSame = depth === 3 || !["python", "markdown"].includes(language);
    return { outline: items, summary: resumer(text, language, isSame ? items : undefined) };
  },
  symbols: listerSymboles,
  definition: trouverDefinition,
  references: trouverReferences,
  /** An edit without a regular expression. */
  edit: (text: string, edit: Edit) => appliquerEdition(text, edit, null),
  diff: (before: string, after: string, rel: string) => ({
    diff: faireDiff(before, after, rel),
    counts: statsDiff(before, after),
  }),
  diffStats: statsDiff,
};
export type TextCall = keyof typeof TEXT_CALLS;
