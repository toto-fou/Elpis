// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/numbered.ts — the blocks of a document, each with the number it is read and changed by: a paragraph, a table, a callout, a whole table of contents. */
import { child, childElements } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { held } from "../document";
import type { WordFile } from "../document";
import { valueOf } from "../design/look";
import { contentsIn } from "./contents";

export interface Block {
  /** From 1. */
  number: number;
  kind: "paragraph" | "table" | "callout" | "contents";
  /** One element, or the lines of a table of contents. */
  elements: XmlElement[];
  /** What goes when it goes, and what others are put beside: the same, or the control that holds nothing else. */
  outer: Group;
}
/** Elements that follow each other, and what holds them: the body, or a content control. */
interface Group {
  parent: XmlElement;
  elements: XmlElement[];
}

const elementsOf = (parent: XmlElement, name: string): XmlElement[] =>
  [...held(parent, name)].map(({ element }) => element);
export const rowsOf = (table: XmlElement): XmlElement[] => elementsOf(table, "w:tr");
export const cellsOf = (row: XmlElement): XmlElement[] => elementsOf(row, "w:tc");

/** The cells of a row, each by the column it starts at; none without a row. */
export function columnsOf(row: XmlElement | undefined): Map<number, XmlElement> {
  const columns = new Map<number, XmlElement>();
  let column = Number(valueOf(row, "w:trPr", "w:gridBefore") || 0);
  for (const cell of row ? cellsOf(row) : []) {
    columns.set(column, cell);
    column += Number(valueOf(cell, "w:tcPr", "w:gridSpan") || 1);
  }
  return columns;
}

/** A table of one cell is a box around some text. */
export const isBox = (table: XmlElement): boolean => {
  const [first, ...others] = rowsOf(table);
  return first !== undefined && others.length === 0 && cellsOf(first).length === 1;
};
const isContents = (control: XmlElement): boolean =>
  valueOf(control, "w:sdtPr", "w:docPartObj", "w:docPartGallery") === "Table of Contents";
/** A line of a table of contents, or of a list of figures. */
export const isEntry = ({ styles }: WordFile, paragraph: XmlElement): boolean =>
  /^(?:toc \d|table of figures)$/iu.test(styles.nameFor(paragraph));

export function numberedBlocks(document: WordFile): Block[] {
  const blocks: Block[] = [];
  // All that a table of contents holds is written again with it.
  const entries = new Set(
    [...contentsIn(document)].flatMap((c) => c.parent.children.slice(c.from, c.to + 1)),
  );
  const visit = (around: XmlElement, control?: Group): void => {
    for (const { element, parent } of held(around, "w:p", "w:tbl", "w:sdt")) {
      const elements = [element];
      const outer = control ?? { parent, elements };
      const add = (kind: Block["kind"]): void =>
        void blocks.push({ number: blocks.length + 1, kind, elements, outer });
      const last = blocks.at(-1);
      if (element.name === "w:tbl") add(isBox(element) ? "callout" : "table");
      else if (element.name === "w:sdt") {
        const content = child(element, "w:sdtContent");
        const isAlone = childElements(content).length === 1;
        if (isContents(element)) add("contents");
        else if (content) visit(content, isAlone ? outer : undefined);
      } else if (!entries.has(element) && !isEntry(document, element)) add("paragraph");
      else if (last?.kind === "contents" && last.outer.parent === parent && last.elements[0]?.name === "w:p")
        last.elements.push(element);
      else add("contents");
    }
  };
  visit(document.body);
  return blocks;
}
