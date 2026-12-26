// SPDX-License-Identifier: MIT
/** packages/office/src/slides/edit.ts — changes to an existing deck, one operation after another; what no operation names keeps its look and its place. */
import type { Context } from "../input/context";
import type { Fields, Notes } from "../input/fields";
import { runOperations } from "../input/operations";
import type { Operations } from "../input/operations";
import { readProperties, writeProperties } from "../ooxml/properties";
import { textOf } from "../ooxml/xml";
import { chooseLanguage } from "../text/language";
import { legible } from "../text/legible";
import { textOperations } from "../text/operations";
import { Deck } from "./deck";
import { Editor } from "./operations/editor";
import { shapeOperations } from "./operations/shapes";
import { slideOperations } from "./operations/slides";
import { summaryOf } from "./read";

const OPERATIONS: Operations<Editor> = { ...textOperations, ...shapeOperations, ...slideOperations };
const EXAMPLE = {
  path: "reports/review.pptx",
  ops: [
    { op: "replace", find: "2025", replace: "2026" },
    { op: "set", slide: 2, shape: 2, text: ["First point", "  Detail", "Second point"] },
    { op: "add_slides", after: 3, slides: [{ layout: "bullets", title: "Next steps", bullets: ["Hire"] }] },
  ],
};
/** Slides read to know the language of a deck that does not say it. */
const SAMPLE = 12;

/** Applies operations to a deck. */
export async function editDeck(
  bytes: Uint8Array,
  given: Fields,
  context: Context,
  notes: Notes,
): Promise<{ bytes: Uint8Array; answer: Fields }> {
  const { ops } = legible(given, notes);
  const deck = Deck.open(bytes);
  if (context.plain) deck.file.makePlain();
  const { language: stored = "", title = "" } = readProperties(deck.file);
  const sample = deck.slides.slice(0, SAMPLE).map(({ part }) => textOf(deck.file.xml(part)));
  const language = chooseLanguage(stored, notes, title, sample);
  const order = deck.slides.map(({ part }) => part).join();
  const editor = new Editor(deck, language, notes, context);
  const done = await runOperations(ops, OPERATIONS, editor, { notes, example: EXAMPLE });
  editor.finish();
  writeProperties(deck.file, {}, context.now);
  const { outline, ...rest } = summaryOf(deck);
  // The titles are told again only when the numbers of the slides have moved.
  const isMoved = deck.slides.map(({ part }) => part).join() !== order;
  const answer = { done, ...rest, ...(isMoved ? { outline } : {}) };
  return { bytes: await deck.save(), answer };
}
