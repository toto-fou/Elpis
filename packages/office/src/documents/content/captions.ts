// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/captions.ts — the caption of a figure or a table: its number is Word's to compute, only its words are rewritten. */
import { isElement, textOf, x } from "../../ooxml/xml";
import type { XmlElement, XmlNode } from "../../ooxml/xml";
import type { Run } from "../../text/inline";
import { fieldsIn } from "./fields";
import { rewriteParagraph } from "./rewriting";
import type { Lost } from "./rewriting";
import type { Words } from "./text";

const SEQUENCE = /^\s*SEQ\b/iu;
/** What stands between the number and the words. */
const BETWEEN = /^[\s\u00a0]*[–—:.|-]?[\s\u00a0]*/u;
/** A number typed again before the words: "Table 3 – ". */
const LABEL = /^\p{L}[\p{L}.]*[\s\u00a0]+\d+(?:[.-]\d+)*[\s\u00a0]*[–—:.|-][\s\u00a0]*/u;

/** Place, among what a paragraph holds, of what follows the number of a caption; null when it has none. */
export function captionTail(paragraph: XmlElement): number | null {
  const { children } = paragraph;
  const number = fieldsIn(paragraph)
    .filter(({ instruction }) => SEQUENCE.test(instruction))
    .map(({ end }) => children.findIndex((e) => isElement(e) && (e === end || e.children.includes(end))))
    .find((at) => at >= 0);
  if (number === undefined) return null;
  // The end of the name it is referred to by goes with it.
  const isNext = (node: XmlNode, at: number): boolean =>
    at > number && isElement(node) && node.name !== "w:bookmarkEnd";
  const next = children.findIndex(isNext);
  const ends = children.slice(0, next < 0 ? undefined : next);
  return Math.max(number, ends.findLastIndex(isElement)) + 1;
}

/** The words of a caption, after its number; "" for none. */
export const captionWords = (paragraph: XmlElement | undefined): string =>
  (paragraph?.children ?? [])
    .slice(paragraph ? (captionTail(paragraph) ?? 0) : 0)
    .map((node) => textOf(node))
    .join("")
    .replace(BETWEEN, "")
    .trim();

/** Rewrites the words of a caption, after its number. */
export function rewriteCaption(
  paragraph: XmlElement,
  [first, ...runs]: readonly Run[],
  words: Words,
  lost?: Lost,
): void {
  const at = captionTail(paragraph) ?? 0;
  const tail = x("w:p", null, paragraph.children.slice(at));
  const [between = ""] = BETWEEN.exec(textOf(tail)) ?? [];
  const said = first ? [{ ...first, text: first.text.replace(LABEL, "") }, ...runs] : [];
  rewriteParagraph(tail, [{ text: between.trim() ? between : " – " }, ...said], words, lost);
  paragraph.children = [...paragraph.children.slice(0, at), ...tail.children];
}
