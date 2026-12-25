// SPDX-License-Identifier: MIT
/** packages/office/src/text/drawn.ts — the paragraphs of what is drawn, in shapes and in charts, rewritten in the look of their first words. */
import { child, childElements, descendants, textOf, x } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import type { Change } from "./replace";

/** The runs of a paragraph that can be rewritten, in groups: cut where a field or a line break stands between them. */
function* pieceGroups(paragraph: XmlElement): Generator<{ text: string; holder: XmlElement }[]> {
  let group: { text: string; holder: XmlElement }[] = [];
  for (const element of childElements(paragraph)) {
    const holder = element.name === "a:r" ? child(element, "a:t") : undefined;
    if (holder) group.push({ text: textOf(holder), holder });
    else if (element.name === "a:br" || element.name === "a:fld") {
      if (group.length > 0) yield group;
      group = [];
    }
  }
  if (group.length > 0) yield group;
}

/** Removes the runs a change left empty, and gives each line of a text its own. */
function tidy(paragraph: XmlElement): void {
  paragraph.children = paragraph.children.flatMap((node) => {
    if (typeof node === "string" || node.name !== "a:r") return [node];
    const look = child(node, "a:rPr");
    const lines = textOf(child(node, "a:t") ?? node).split("\n");
    return lines.flatMap((line, i) => [
      ...(i > 0 ? [x("a:br", null, look ?? null)] : []),
      ...(line ? [x("a:r", null, look ?? null, x("a:t", null, line))] : []),
    ]);
  });
}

/** Applies a change to every paragraph drawn in a part; returns how many places it changed. */
export function rewriteDrawn(root: XmlElement, change: Change): number {
  let count = 0;
  for (const paragraph of descendants(root, "a:p")) {
    let changed = 0;
    for (const pieces of pieceGroups(paragraph)) {
      const found = change(pieces);
      if (found > 0) for (const { text, holder } of pieces) holder.children = [text];
      changed += found;
    }
    if (changed > 0) tidy(paragraph);
    count += changed;
  }
  return count;
}
