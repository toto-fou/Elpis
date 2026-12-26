// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/checkbox.ts — the box of a point, which Word ticks at a click. */
import { child, childElements, descendants, ensure, isElement, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Run } from "../../text/inline";
import { SYMBOLS } from "../design/look";
import { rewriteParagraph } from "./rewriting";
import type { Lost } from "./rewriting";
import type { TextWriter, Words } from "./text";

/** The signs of the two states, by their code. */
const SIGNS = { checked: "2612", unchecked: "2610" };
const ORDER = ["w14:checked", "w14:checkedState", "w14:uncheckedState"];
const signOf = (code: string): string => String.fromCodePoint(parseInt(code, 16));

export function boxElement(writer: TextWriter, isDone: boolean): XmlElement {
  const states = Object.entries(SIGNS).map(([state, code]) =>
    x(`w14:${state}State`, { "w14:val": code, "w14:font": SYMBOLS }),
  );
  const sign = signOf(isDone ? SIGNS.checked : SIGNS.unchecked);
  return x("w:sdt", null, [
    x("w:sdtPr", null, x("w14:checkbox", null, x("w14:checked", { "w14:val": isDone ? 1 : 0 }), states)),
    x("w:sdtContent", null, writer.runs([{ text: sign, symbol: true }])),
  ]);
}

const checkboxOf = (control: XmlElement | undefined): XmlElement | undefined =>
  child(child(control, "w:sdtPr"), "w14:checkbox");
export const boxIn = (paragraph: XmlElement): XmlElement | undefined =>
  childElements(paragraph, "w:sdt").find(checkboxOf);

/** Ticks a box, or clears it. */
export function tick(box: XmlElement, isDone: boolean): void {
  const checkbox = checkboxOf(box);
  const [sign] = descendants(box, "w:t");
  if (!checkbox || !sign) return;
  const state = isDone ? "checked" : "unchecked";
  const code = child(checkbox, `w14:${state}State`)?.attributes["w14:val"] ?? SIGNS[state];
  ensure(checkbox, "w14:checked", ORDER).attributes["w14:val"] = isDone ? "1" : "0";
  sign.children = [signOf(code)];
}

/** Rewrites the words of a point after its box. */
export function rewritePoint(paragraph: XmlElement, runs: readonly Run[], words: Words, lost: Lost): void {
  const box = paragraph.children.findIndex((node) => isElement(node) && node.name === "w:sdt");
  const head = paragraph.children.splice(0, box + 1);
  rewriteParagraph(paragraph, [{ text: "\t" }, ...runs], words, lost);
  paragraph.children.unshift(...head);
}
