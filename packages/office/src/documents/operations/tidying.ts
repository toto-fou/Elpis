// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/tidying.ts — what the operations leave behind them, cleared once all is done: the places of what went, the pages with nothing more on them, the tables that touch. */
import { child, childElements, ensure, isElement, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import {
  isLineBetween,
  lineBetween,
  PARAGRAPH_ORDER,
  propertiesOf,
  sectionIn,
  twips,
  valueOf,
} from "../design/look";
import type { StyleBook } from "../design/stylebook";

/** Holds the place of a block that was taken away, until all is done. */
export const GONE = "gone";
/** Space between a table and the text under it, in points. */
const ROOM = 10;

const isTable = (element: XmlElement | undefined): boolean => element?.name === "w:tbl";

/** The elements that stay: neither the places of what went, nor the end of a section all the blocks of which went. */
function keptOf(all: readonly XmlElement[]): XmlElement[] {
  let [isEmpty, hasGone] = [true, false];
  return all.filter((element) => {
    if (element.name === GONE) {
      hasGone = true;
      return false;
    }
    const isEnd = element.name === "w:p" && sectionIn(element) !== undefined;
    if (isEnd && childElements(element).length === 1 && isEmpty && hasGone) return false;
    [isEmpty, hasGone] = isEnd ? [true, false] : [false, hasGone];
    return true;
  });
}

/** The text under a new table does not touch it. */
function giveRoom(text: XmlElement | undefined, styles: StyleBook): void {
  if (text?.name !== "w:p" || !textOf(text).trim()) return;
  const above = (holder: XmlElement): string | undefined =>
    child(child(holder, "w:pPr"), "w:spacing")?.attributes["w:before"];
  const own = above(text) ?? styles.find(valueOf(text, "w:pPr", "w:pStyle"), above);
  if (Number(own ?? 0) < twips(ROOM / 2))
    ensure(propertiesOf(text), "w:spacing", PARAGRAPH_ORDER).attributes["w:before"] = String(twips(ROOM));
}

/** Clears what holds blocks that changed; `added` are the new ones. */
export function tidy(parent: XmlElement, added: ReadonlySet<XmlElement>, styles: StyleBook): void {
  const kept = keptOf(parent.children.filter(isElement));
  const blocks = kept.filter((element) => element.name !== "w:p" || !isLineBetween(element));
  // Two tables that touch are one to Word.
  parent.children = blocks.flatMap((element, i) =>
    isTable(element) && isTable(blocks[i + 1]) ? [element, lineBetween()] : [element],
  );
  for (const [i, element] of blocks.entries())
    if (isTable(element) && added.has(element)) giveRoom(blocks[i + 1], styles);
}
