// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/text.ts — changes to the words of a whole document: those shared with a deck, and a field filled with several blocks. */
import { fold, isFields, isOff, plainText } from "../../input/fields";
import type { Fields } from "../../input/fields";
import { childElements, descendants, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inlineRuns } from "../../text/inline";
import { readBlocks } from "../../text/markdown";
import { fillFields, textOperations as shared } from "../../text/operations";
import { fieldAlone } from "../../text/replace";
import { fillControls } from "../content/controls";
import { readPictures } from "../content/pictures";
import type { Block } from "../content/numbered";
import { askedIn, copies, decide, flattened, isMark, isRepeated, isRowOf } from "../content/repeating";
import type { Around } from "../content/repeating";
import { rewriteParagraph } from "../content/rewriting";
import type { Words } from "../content/text";
import { operation } from "./editor";
import type { Editor } from "./editor";
import { rowsBefore } from "./tables";

const PICTURE = /!\[([^\]\n]*)\]\([^)\n]+\)(?:\{[^{}\n]*\})?/u;

/** A text that makes more than the words of one paragraph: a list, a table, several paragraphs. */
const isBlocks = (text: string): boolean => {
  const blocks = readBlocks(text).filter(({ type }) => type !== "space");
  return blocks.length > 1 || (blocks[0] !== undefined && blocks[0].type !== "paragraph");
};

/** The blocks between two marks of a name, "{{#items}}" and "{{/items}}", with these. */
function* partsOf(editor: Editor, name: string): Generator<{ marks: Block[]; blocks: Block[] }> {
  const isOne = (block: Block, sign: "#" | "/"): boolean =>
    !editor.isGone(block) && isMark(block.elements[0], sign, name);
  for (const start of editor.blocks) {
    const end = isOne(start, "#") && editor.blocks.slice(start.number).find((block) => isOne(block, "/"));
    if (end) yield { marks: [start, end], blocks: editor.between(start, end).slice(1, -1) };
  }
}

/** Keeps or takes away the blocks that depend on a value; those of a part that is `repeated` wait for each of its items. */
function choosePart(
  editor: Editor,
  name: string,
  isKept: boolean,
  { repeated, settled }: { repeated: ReadonlySet<Block>; settled: Set<string> },
): void {
  for (const { marks, blocks } of partsOf(editor, name)) {
    if (marks.some((mark) => repeated.has(mark))) continue;
    settled.add(fold(name));
    if (!isKept) for (const asked of askedIn(blocks.flatMap(({ elements }) => elements))) settled.add(asked);
    for (const block of isKept ? marks : [...marks, ...blocks]) editor.remove(block);
  }
}

/** Repeats what a document repeats for the items of a list: blocks between two marks, rows; says whether there was any. */
function repeat(editor: Editor, name: string, items: readonly Fields[], around: Around): boolean {
  const { document } = editor;
  let isFound = false;
  for (const { marks, blocks } of partsOf(editor, name)) {
    const models = blocks.flatMap(({ elements }) => elements);
    editor.put(copies(document, models, name, items, around), marks[0], "before");
    for (const block of [...marks, ...blocks]) editor.remove(block);
    isFound = true;
  }
  for (const table of [...descendants(document.body, "w:tbl")])
    for (const part of rowsBefore(editor, table).parts) {
      const [row] = part.elements;
      if (!row || editor.isGone(part) || !isRowOf(row, name)) continue;
      editor.put(copies(document, [row], name, items, around), part, "before");
      editor.remove(part);
      isFound = true;
    }
  return isFound;
}

/** Puts pictures in the place of the fields that are alone in a line: in a cell, in a header; those of the text itself become figures. */
function fillPictures(root: XmlElement, values: Fields, words: Words, isBody: boolean): string[] {
  const known = Object.entries(values).filter(([, value]) => PICTURE.test(plainText(value)));
  if (known.length === 0) return [];
  const own = new Set(isBody ? childElements(root).flatMap((body) => childElements(body, "w:p")) : []);
  return [...descendants(root, "w:p")].flatMap((paragraph) => {
    const field = fold(fieldAlone(textOf(paragraph)) ?? "");
    const [name, value] = known.find(([one]) => fold(one) === field) ?? [];
    if (name === undefined || own.has(paragraph)) return [];
    rewriteParagraph(paragraph, inlineRuns(plainText(value)), words);
    return [name];
  });
}

/** Fills the fields and the controls of a form; one that is alone in its paragraph can take several blocks, and a list of items repeats its part. */
const fill = operation({
  ...shared.fill,
  run: async (editor, asked) => {
    const given = asked.required("values", {
      op: "fill",
      values: { client: "ACME", items: [{ name: "Desk" }] },
    });
    if (!isFields(given)) throw asked.refuse("'values' must be an object {field: value}");
    const { document, file } = editor;
    const all = Object.entries(given);
    const lists = Object.fromEntries(all.filter((one): one is [string, Fields[]] => isRepeated(one[1])));
    const single = flattened(Object.fromEntries(all.filter(([, value]) => !isRepeated(value))));
    const settled = new Set<string>();
    const parts = Object.keys(lists).flatMap((name) => [...partsOf(editor, name)]);
    const repeated = new Set(parts.flatMap(({ blocks }) => blocks));
    for (const [name, value] of Object.entries(single))
      choosePart(editor, name, !isOff(value), { repeated, settled });
    const around = { values: { ...single, ...lists }, settled };
    const done = new Set(
      Object.keys(lists).filter((name) => repeat(editor, name, lists[name] ?? [], around)),
    );
    await readPictures(Object.values(single).map(plainText), editor.context, editor.notes, editor.pictures);
    const { words } = editor;
    const beside = file.relations(document.main).filter(({ kind }) => /^(?:header|footer)$/u.test(kind));
    for (const part of [document.main, ...new Set(beside.map(({ target }) => target))]) {
      const root = file.xml(part);
      const marked = askedIn([root]);
      const holder = part === document.main ? document.body : root;
      const decided = Object.entries(single).filter(
        ([name, value]) => marked.has(fold(name)) && decide(holder, name, value, settled),
      );
      const names = [
        ...decided.map(([name]) => name),
        ...fillControls(file.xml(part), given, { ...words, part }),
        ...fillPictures(file.xml(part), single, { ...words, part }, part === document.main),
      ];
      if (names.length > 0) file.edit(part);
      for (const name of names) done.add(name);
    }
    for (const name of [...Object.keys(single), ...Object.keys(lists)])
      if (settled.has(fold(name))) done.add(name);
    const values = new Map(
      Object.entries(single).map(([name, value]) => [fold(name), { name, text: plainText(value) }]),
    );
    for (const block of editor.blocks) {
      const [paragraph] = block.elements;
      if (block.kind !== "paragraph" || !paragraph) continue;
      const value = values.get(fold(fieldAlone(textOf(paragraph)) ?? ""));
      if (!value || !isBlocks(value.text)) continue;
      editor.exchange(block, await editor.write(asked, value.text, block, "before"));
      done.add(value.name);
    }
    // In the middle of a sentence, a picture is what it is called.
    const said = Object.entries(single).map(([name, value]) => [
      name,
      typeof value === "string" ? value.replace(PICTURE, "$1") : value,
    ]);
    const unplaced = Object.keys(lists).filter((name) => !done.has(name));
    if (unplaced.length > 0)
      editor.notes.warn(`${asked.where}: no row nor block repeats ${unplaced.join(", ")}`);
    return fillFields(editor, asked, done, Object.fromEntries(said) as Fields);
  },
});

export const textOperations = { ...shared, fill };
