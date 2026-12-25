// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/controls.ts — the content controls of a form made in Word: what each is called, what it holds, and how it is filled. */
import { flag, fold, plainText } from "../../input/fields";
import type { Fields } from "../../input/fields";
import { child, childElements, descendants, removeChildren, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inlineRuns } from "../../text/inline";
import { valueOf } from "../design/look";
import { tick } from "./checkbox";
import { settle } from "./replacing";
import { isRepeated } from "./repeating";
import { replicaOf, rewriteParagraph } from "./rewriting";
import type { Words } from "./text";

const namesOf = (control: XmlElement): string[] =>
  ["w:alias", "w:tag"].flatMap((name) => valueOf(control, "w:sdtPr", name) ?? []).filter(Boolean);
const has = (control: XmlElement, name: RegExp): boolean =>
  childElements(child(control, "w:sdtPr")).some((e) => name.test(e.name));

/** The controls that have a name, whatever holds them. */
const controlsIn = (root: XmlElement): XmlElement[] =>
  [...descendants(root, "w:sdt")].filter((control) => namesOf(control).length > 0);

/** What the controls of a form hold, by their name: "" for one that waits for its words. */
export const formOf = (root: XmlElement): Fields =>
  Object.fromEntries(
    controlsIn(root).map((control) => {
      const isWaiting = has(control, /^w:showingPlcHdr$/u);
      return [
        namesOf(control)[0],
        isWaiting ? "" : textOf(child(control, "w:sdtContent") ?? control).slice(0, 80),
      ];
    }),
  );

/** The words of a list a control offers: the one that was meant, as the control writes it. */
function offered(control: XmlElement, text: string): string {
  const items = [...descendants(child(control, "w:sdtPr") ?? control, "w:listItem")];
  const words = items.map((e) => [
    e.attributes["w:displayText"] ?? e.attributes["w:value"] ?? "",
    e.attributes["w:value"],
  ]);
  return words.find((all) => all.some((one) => fold(one) === fold(text)))?.[0] ?? text;
}

/** Writes a text in a control, in the look of what it holds. */
function write(control: XmlElement, text: string, words: Words): void {
  const content = child(control, "w:sdtContent");
  if (!content) return;
  settle(control);
  const [paragraph, ...others] = descendants(content, "w:p");
  if (paragraph) {
    rewriteParagraph(paragraph, inlineRuns(text), words);
    removeChildren(content, (e) => others.includes(e));
    return;
  }
  const line = x("w:p", null, childElements(content));
  rewriteParagraph(line, inlineRuns(text), words);
  content.children = childElements(line);
}

/** Repeats the part of a form made to be, once for each of the values. */
function repeat(control: XmlElement, values: readonly Fields[], words: Words): boolean {
  const content = child(control, "w:sdtContent");
  const isItem = (e: XmlElement): boolean => e.name === "w:sdt" && has(e, /:repeatingSectionItem$/u);
  const model = childElements(content).find(isItem);
  if (!content || !model) return false;
  // Such a control keeps one item at least: with none to write, it is an empty one.
  const empty = Object.fromEntries(controlsIn(model).map((one) => [namesOf(one)[0], ""]));
  const ids = { next: () => words.document.next("wp:docPr") };
  content.children = (values.length > 0 ? values : [empty]).map((one) => {
    const copy = replicaOf(model, ids);
    fillControls(copy, one, words);
    return copy;
  });
  return true;
}

/** Fills the controls that values name; returns the names that were found. */
export function fillControls(root: XmlElement, values: Fields, words: Words): Set<string> {
  const known = new Map(Object.entries(values).map(([name, value]) => [fold(name), { name, value }]));
  const used = new Set<string>();
  for (const control of controlsIn(root)) {
    const found = namesOf(control).flatMap((name) => known.get(fold(name)) ?? [])[0];
    if (!found) continue;
    const { name, value } = found;
    const isList = isRepeated(value);
    if (isList && !repeat(control, value, words)) continue;
    if (!isList && has(control, /^w14:checkbox$/u)) tick(control, flag(value));
    else if (!isList) write(control, offered(control, plainText(value)), words);
    used.add(name);
  }
  return used;
}
