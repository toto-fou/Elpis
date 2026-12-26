// SPDX-License-Identifier: MIT
/** packages/office/test/slides/tools.ts — builds, edits and reads decks in one line, for the tests of this folder. */
import { Notes } from "../../src/input/fields";
import type { Fields } from "../../src/input/fields";
import { OfficePackage } from "../../src/ooxml/package";
import { createDeck } from "../../src/slides/create";
import { editDeck } from "../../src/slides/edit";
import { readDeck } from "../../src/slides/read";
import { BAR, contextOf } from "../context";
import type { Made } from "../context";

export { BAR, BROKEN, FLOWS } from "../context";

export async function create(
  request: Fields,
  files: Readonly<Record<string, Uint8Array>> = {},
): Promise<Made> {
  const notes = new Notes();
  const made = await createDeck(request, contextOf(files), notes);
  return { ...made, fixes: notes.fixes, warnings: notes.warnings };
}

export async function edit(bytes: Uint8Array, ...ops: Fields[]): Promise<Made> {
  const notes = new Notes();
  const made = await editDeck(bytes, { ops }, contextOf({}), notes);
  return { ...made, fixes: notes.fixes, warnings: notes.warnings };
}

export interface ShownSlide {
  slide: number;
  layout: string;
  title: string;
  notes?: string;
  shapes: { shape: number; kind: string; text?: string; rows?: string[][]; series?: unknown[] }[];
}

/** One slide in full, as pptx_read shows it. */
export function slideAt(bytes: Uint8Array, slide: number): ShownSlide {
  const [shown] = readDeck(bytes, { slide })["slides"] as ShownSlide[];
  if (shown === undefined) throw new Error(`no slide ${slide}`);
  return shown;
}

export const titlesOf = (bytes: Uint8Array): string[] =>
  (readDeck(bytes, {})["slides"] as ShownSlide[]).map(({ title }) => title);

/** A deck with the text of one of its parts changed by hand, as another program would write it. */
export async function altered(
  bytes: Uint8Array,
  part: string,
  change: (xml: string) => string,
): Promise<Uint8Array> {
  const file = OfficePackage.open(bytes);
  const [before, type] = [file.text(part), file.contentType(part)];
  const after = change(before);
  if (after === before) throw new Error(`nothing to change in ${part}`);
  file.set(part, new TextEncoder().encode(after), type);
  return file.write();
}

/** The parts of a deck under a folder, in order. */
export const partsIn = (bytes: Uint8Array, folder: string): string[] =>
  OfficePackage.open(bytes)
    .names()
    .filter((name) => name.startsWith(folder) && !name.endsWith(".rels"))
    .sort();

/** The deck most tests start from. */
export const REVIEW: Fields = {
  title: "Quarterly review",
  lang: "en",
  footer: "Board",
  slides: [
    { layout: "title", title: "Quarterly review", subtitle: "Third quarter 2026" },
    {
      layout: "bullets",
      title: "What changed",
      bullets: ["Two contracts signed", "  In energy", "Hiring is late"],
      notes: "Thank the team",
    },
    { layout: "chart", title: "Revenue grows", chart: `!${BAR}` },
    {
      layout: "table",
      title: "Regions",
      table: {
        header: ["Region", "Sales"],
        rows: [
          ["North", "1 200"],
          ["South", "980"],
          ["Total", "2 180"],
        ],
      },
    },
    { layout: "two_content", title: "Site", left: { image: "site.png" }, right: ["Open in May"] },
  ],
};
