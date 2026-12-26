// SPDX-License-Identifier: MIT
/** packages/office/src/documents/edit.ts — changes to an existing document, one operation after another; its look, and all that no operation names, stay as they are. */
import type { Context } from "../input/context";
import { flag, isOff, plainText } from "../input/fields";
import type { Fields, Notes } from "../input/fields";
import { runOperations } from "../input/operations";
import type { Operations } from "../input/operations";
import { readProperties, writeProperties } from "../ooxml/properties";
import { textOf } from "../ooxml/xml";
import { chooseLanguage } from "../text/language";
import { legible } from "../text/legible";
import { WordFile } from "./document";
import { blockOperations } from "./operations/blocks";
import { Editor } from "./operations/editor";
import { formatOperations } from "./operations/format";
import { pageOperations } from "./operations/pages";
import { AUTHOR, reviewOperations } from "./operations/review";
import { tableOperations } from "./operations/tables";
import { textOperations } from "./operations/text";
import { summaryOf } from "./read";

const OPERATIONS: Operations<Editor> = {
  ...textOperations,
  ...blockOperations,
  ...tableOperations,
  ...formatOperations,
  ...pageOperations,
  ...reviewOperations,
};
const EXAMPLE = {
  path: "reports/summary.docx",
  ops: [
    { op: "replace", find: "2025", replace: "2026" },
    { op: "set", block: 12, text: "New text of the paragraph" },
    { op: "insert", after: "Results", content: "A new paragraph.\n\n- and a list" },
  ],
};
/** Blocks read to know the language of a document that does not say it. */
const SAMPLE = 60;

/** Applies operations to a document. */
export async function editDocument(
  bytes: Uint8Array,
  given: Fields,
  context: Context,
  notes: Notes,
): Promise<{ bytes: Uint8Array; answer: Fields }> {
  const { ops, track } = legible(given, notes);
  const document = WordFile.open(bytes);
  if (context.plain) document.file.makePlain();
  const { language: stored = "", title = "" } = readProperties(document.file);
  const sample = document
    .blocks()
    .slice(0, SAMPLE)
    .map(({ element }) => textOf(element));
  const language = chooseLanguage(stored, notes, title, sample);
  const isTracked = !isOff(track);
  const editor = new Editor(document, language, notes, context);
  if (isTracked) editor.track();
  const done = await runOperations(ops, OPERATIONS, editor, { notes, example: EXAMPLE });
  editor.finish(isTracked && !flag(track) ? plainText(track).trim() : AUTHOR);
  writeProperties(document.file, {}, context.now);
  const answer = { done, ...summaryOf(document, editor.blocks) };
  return { bytes: await document.save(), answer };
}
