// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/standing.ts — what stands for some words of a paragraph: a reference, a link inside the document, a control, a formula; it stays when the new words say the same. */
import { child, childElements, descendants, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { fieldsIn } from "./fields";
import { APART, keptIn, runsIn, wordsIn } from "./runs";
import { textElements } from "./text";

export interface Standing {
  shown: string;
  elements: XmlElement[];
  /** What to call it when its words are gone; a link goes with its words. */
  thing?: string | undefined;
}

const NAMES = ["w:fldSimple", "w:hyperlink", "w:sdt", "m:oMath"];
/** What to call a field; a reference goes with its words. */
const fieldName = (instruction: string): string | undefined =>
  /^\s*REF\b/iu.test(instruction) ? undefined : "a field";
/** The spaces that keep words on one line are read as plain ones. */
const spaced = (text: string): string => text.replaceAll("\u00a0", " ");

export function standingIn(paragraph: XmlElement): Standing[] {
  const found: Standing[] = [];
  const add = (elements: XmlElement[], text: string, thing?: string): void => {
    const shown = spaced(text).trim();
    if (shown) found.push({ shown, elements, thing });
  };
  const isOpen = ({ name }: XmlElement): boolean => !APART.test(name) && !NAMES.includes(name);
  for (const element of descendants(paragraph, NAMES, isOpen)) {
    const { name, attributes } = element;
    const { called, objects } = keptIn(element);
    if (called.size > 0 || objects.length > 0) continue;
    const text = [...runsIn(element)].map(({ run }) => wordsIn(run)).join("");
    if (name === "w:sdt") add([element], text, "a control");
    else if (name === "m:oMath") add([element], textOf(element), "a formula");
    else if (name !== "w:hyperlink") add([element], text, fieldName(attributes["w:instr"] ?? ""));
    else if (!attributes["r:id"]) add([element], text);
  }
  const runs = [...runsIn(paragraph)].map(({ run }) => run);
  const at = (mark: XmlElement): number => runs.findIndex((run) => run.children.includes(mark));
  // A field in several runs.
  for (const { start, end, depth, instruction, texts } of fieldsIn(paragraph)) {
    if (depth > 0) continue;
    const [from, to] = [at(start), at(end)];
    if (from >= 0 && from < to)
      add(runs.slice(from, to + 1), texts.map(textOf).join(""), fieldName(instruction));
  }
  return found;
}

/** Puts what stood for some words back where the new text says the same; `used` receives it. */
export function relink(
  written: readonly XmlElement[],
  standing: readonly Standing[],
  used: Set<Standing>,
): XmlElement[] {
  return written.flatMap((run) => {
    const text = wordsIn(run);
    for (const one of standing) {
      const at = spaced(text).indexOf(one.shown);
      if (at < 0 || run.name !== "w:r" || childElements(run, "w:t").length !== 1) continue;
      const [before, after] = [text.slice(0, at), text.slice(at + one.shown.length)];
      // "Table 1" is not said by "Table 12".
      if (/[\p{L}\p{N}]$/u.test(before) || /^[\p{L}\p{N}]/u.test(after)) continue;
      const part = (words: string): XmlElement[] =>
        words ? [x("w:r", null, child(run, "w:rPr"), textElements(words))] : [];
      used.add(one);
      return [
        ...relink(part(before), standing, used),
        ...one.elements,
        ...relink(part(after), standing, used),
      ];
    }
    return [run];
  });
}
