// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/pictures.ts — the pictures that stand in a line of words: a logo in a header, a signature in a cell. */
import type { Context, Picture } from "../../input/context";
import type { Notes } from "../../input/fields";
import { inlineRuns } from "../../text/inline";

/** Those that were read, by their path. */
export type Pictures = Map<string, Picture>;

/** Reads the pictures that texts name, before they are written: one that cannot be placed leaves its words. */
export async function readPictures(
  texts: Iterable<string>,
  { picture }: Pick<Context, "picture">,
  notes: Notes,
  known: Pictures = new Map(),
): Promise<Pictures> {
  for (const text of texts)
    for (const run of text.includes("![") ? inlineRuns(text) : []) {
      const { path } = run.picture ?? {};
      if (path === undefined || known.has(path)) continue;
      const found = await picture(path);
      if (typeof found === "string") notes.warn(`picture '${path}' ${found}: its words are written instead`);
      else known.set(path, found);
    }
  return known;
}
