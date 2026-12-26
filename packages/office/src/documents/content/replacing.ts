// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/replacing.ts — words replaced wherever they are in a part, each in the look of the text it stands in. */
import { child, childElements, descendants, removeChildren, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Change } from "../../text/replace";
import { APART } from "./runs";
import { textElements } from "./text";

/** A text of a run. */
interface Piece {
  text: string;
  holder: XmlElement;
  run: XmlElement;
}

const BETWEEN = /^w:(?:tab|br|cr|fldChar|fldSimple)$/u;

/** The texts of a paragraph, in groups cut where a tab, a line break or a field stands between them. */
function piecesOf(paragraph: XmlElement): Piece[][] {
  const groups: Piece[][] = [[]];
  const visit = (parent: XmlElement): void => {
    for (const element of childElements(parent)) {
      const { name } = element;
      if (name === "w:t") groups.at(-1)?.push({ text: textOf(element), holder: element, run: parent });
      else if (BETWEEN.test(name)) {
        groups.push([]);
        if (name === "w:fldSimple") visit(element);
      } else if (!APART.test(name)) visit(element);
      if (name === "w:fldSimple") groups.push([]);
    }
  };
  visit(paragraph);
  return groups.filter((group) => group.length > 0);
}

/** A control of a form holds a true text once it is filled: neither the words that ask for one, nor a value kept elsewhere, that Word would write again. */
export function settle(control: XmlElement): void {
  const properties = child(control, "w:sdtPr");
  if (!properties) return;
  removeChildren(properties, ({ name }) => name.endsWith(":dataBinding"));
  if (!child(properties, "w:showingPlcHdr")) return;
  removeChildren(properties, (e) => e.name === "w:showingPlcHdr");
  for (const look of descendants(control, "w:rPr"))
    removeChildren(look, (e) => e.name === "w:rStyle" && /placeholder/iu.test(e.attributes["w:val"] ?? ""));
}

/** Changes the texts of a part, and settles the controls whose words are other ones. */
export function settling<Result>(root: XmlElement, change: () => Result): Result {
  const before = [...descendants(root, "w:sdt")].map((control) => [control, textOf(control)] as const);
  const result = change();
  for (const [control, text] of before) if (textOf(control) !== text) settle(control);
  return result;
}

/** Applies a change to the texts of a part; returns how many places it changed, the copies kept for old readers apart. */
export function rewriteTexts(root: XmlElement, change: Change, skips: (p: XmlElement) => boolean): number {
  let count = 0;
  const pass = (paragraph: XmlElement): number => {
    let changed = 0;
    for (const pieces of piecesOf(paragraph)) {
      const before = pieces.map((piece) => piece.text);
      const done = change(pieces);
      if (done === 0) continue;
      changed += done;
      for (const [i, { text, holder, run }] of pieces.entries())
        if (text !== before[i]) run.children.splice(run.children.indexOf(holder), 1, ...textElements(text));
    }
    return changed;
  };
  settling(root, () => {
    for (const paragraph of descendants(root, "w:p", (e) => e.name !== "mc:Fallback")) {
      const changed = pass(paragraph);
      if (!skips(paragraph)) count += changed;
    }
    for (const copy of descendants(root, "mc:Fallback")) for (const p of descendants(copy, "w:p")) pass(p);
  });
  return count;
}
