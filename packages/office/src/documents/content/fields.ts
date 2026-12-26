// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/fields.ts — what Word computes and a file keeps as text: the numbers of captions and the references to them; brought up to date before a file is written. */
import { childElements, descendants, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { WordFile } from "../document";

/** A field: the marks it starts and ends with, the same for one of a single element, and the places of the text it shows. */
interface Field {
  start: XmlElement;
  end: XmlElement;
  /** The fields it is inside. */
  depth: number;
  instruction: string;
  texts: XmlElement[];
  /** The same one, in what is kept for old readers. */
  copy?: Field | undefined;
}

/** The fields of a part, from the first closed to the last; one inside another comes before it. */
export function fieldsIn(root: XmlElement): Field[] {
  const open: (Field & { isShown: boolean })[] = [];
  const closed: Field[] = [];
  const start = (mark: XmlElement, instruction: string, isShown: boolean): void =>
    void open.push({ start: mark, end: mark, depth: open.length, instruction, texts: [], isShown });
  const close = (end: XmlElement): void => {
    const last = open.pop();
    if (last) closed.push({ ...last, end });
  };
  const visit = (element: XmlElement): void => {
    const { name, attributes, children } = element;
    if (name === "w:t") {
      for (const around of open) if (around.isShown) around.texts.push(element);
      return;
    }
    if (name === "w:instrText") {
      const last = open.at(-1);
      if (last && !last.isShown) last.instruction += textOf(element);
      return;
    }
    if (name === "w:fldChar") {
      const type = attributes["w:fldCharType"];
      const last = open.at(-1);
      if (type === "begin") start(element, "", false);
      else if (type !== "separate") close(element);
      else if (last) last.isShown = true;
    }
    if (name === "mc:AlternateContent") {
      const [first, ...others] = childElements(element).map((way) => {
        const at = closed.length;
        visit(way);
        return closed.splice(at);
      });
      const copies = others.at(-1);
      closed.push(...(first ?? []).map((one, i) => ({ ...one, copy: copies?.[i] })));
      return;
    }
    const isSimple = name === "w:fldSimple";
    if (isSimple) start(element, attributes["w:instr"] ?? "", true);
    for (const node of children) if (typeof node !== "string") visit(node);
    if (isSimple) close(element);
  };
  visit(root);
  return closed;
}

/** Marks of fields that have no other end in a part. */
export function openFields(root: XmlElement): number {
  let [open, lost] = [0, 0];
  for (const { attributes } of descendants(root, "w:fldChar")) {
    const type = attributes["w:fldCharType"];
    if (type === "begin") open += 1;
    else if (type === "end" && open > 0) open -= 1;
    else if (type === "end") lost += 1;
  }
  return open + lost;
}

/** Writes what a field shows: in its first text, the others being emptied. */
function show({ texts, copy }: Field, text: string): void {
  for (const [i, element] of texts.entries()) element.children = i === 0 ? [text] : [];
  if (copy) show(copy, text);
}

/** The word under which a document numbers its tables, or its figures, when it does. */
export function sequenceOf(document: WordFile, kind: "table" | "figure"): string | undefined {
  const known = kind === "table" ? /^tab/iu : /^(?:fig|abb|illustration|graph|image|sch[eé]ma)/iu;
  for (const { instruction } of fieldsIn(document.file.xml(document.main))) {
    const [, name = ""] = /^\s*SEQ\s+"?([^\s"\\]+)/iu.exec(instruction) ?? [];
    if (known.test(name)) return name;
  }
  return undefined;
}

type Shown = readonly [field: Field, text: string];

/** The number of each caption, counted in their order. */
function numbersOf(fields: readonly Field[]): Shown[] {
  const counts = new Map<string, number>();
  return fields.flatMap((found): Shown[] => {
    const [name = "", target = "", ...switches] = found.instruction.trim().split(/\s+/u);
    // Numbers that restart at each chapter, or are not figures, are left to Word.
    if (!/^SEQ$/iu.test(name) || /\\s|\\\*\s*(?!ARABIC)[A-Z]/iu.test(switches.join(" "))) return [];
    const next = switches.includes("\\r")
      ? Number(switches[switches.indexOf("\\r") + 1])
      : (counts.get(target) ?? 0) + (switches.includes("\\c") ? 0 : 1);
    counts.set(target, next);
    return [[found, String(next)]];
  });
}

/** The words each reference repeats; one that gives a number or a place is left to Word. */
function repeatedIn(fields: readonly Field[], root: XmlElement): Shown[] {
  const repeating = fields.filter(({ instruction }) => /^\s*REF\s(?!.*\\[nprw]\b)/iu.test(instruction));
  const named = repeating.length > 0 ? bookmarkTexts(root) : new Map<string, string>();
  return repeating.flatMap((found): Shown[] => {
    const text = named.get(found.instruction.trim().split(/\s+/u)[1] ?? "");
    return text ? [[found, text]] : [];
  });
}

/** What the fields of a document should show, and what they do. */
export type FieldState = ReadonlyMap<XmlElement, { due: string; shown: string }>;
const shownBy = ({ texts }: Field): string => texts.map(textOf).join("");
export function fieldState({ file, main }: WordFile): FieldState {
  const root = file.xml(main);
  const fields = fieldsIn(root);
  const all = [...numbersOf(fields), ...repeatedIn(fields, root)];
  return new Map(all.map(([field, due]) => [field.start, { due, shown: shownBy(field) }]));
}

/** Numbers the captions, then writes what is said of them elsewhere; what is due as it was `before` a change shows what it did. */
export function renumber(document: WordFile, before?: FieldState): void {
  const root = document.edit();
  const fields = fieldsIn(root);
  // What is repeated is read once the numbers are written.
  for (const read of [numbersOf, repeatedIn])
    for (const [found, due] of read(fields, root)) {
      const old = before?.get(found.start);
      // One that was deleted showed nothing.
      const text = old?.due === due && old.shown ? old.shown : due;
      if (shownBy(found) !== text) show(found, text);
    }
}

/** The text each bookmark goes around, when it holds in one paragraph. */
function bookmarkTexts(root: XmlElement): Map<string, string> {
  const texts = new Map<string, string>();
  const visit = (parent: XmlElement): void => {
    const open = new Map<string, string>();
    for (const element of childElements(parent)) {
      const { "w:id": id = "", "w:name": name = "" } = element.attributes;
      if (element.name === "w:bookmarkStart") {
        open.set(id, name);
        texts.set(name, "");
      } else if (element.name === "w:bookmarkEnd") open.delete(id);
      else {
        for (const n of open.values()) texts.set(n, (texts.get(n) ?? "") + shownText(element));
        visit(element);
      }
    }
  };
  visit(root);
  return texts;
}

/** The text of an element as it is read: without the code of its fields. */
export function shownText(element: XmlElement): string {
  if (element.name === "w:t") return textOf(element);
  return childElements(element).map(shownText).join("");
}
