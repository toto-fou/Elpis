// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/rewriting.ts — the words of a paragraph that is already there, changed in its own look: its notes, its drawings, its bookmarks and what others said of it stay */
import { child, childElements, descendants, removeChildren, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inlineRuns } from "../../text/inline";
import type { Run } from "../../text/inline";
import { isOn, SYMBOLS } from "../design/look";
import { held } from "../document";
import { ENDS, isNote, isThing, keptIn, only, runsIn, STARTS, wordsIn } from "./runs";
import { relink, standingIn } from "./standing";
import type { Standing } from "./standing";
import { TextWriter } from "./text";
import type { Words } from "./text";

/** The words of runs, and the tabs between them. */
const textWithTabs = (runs: readonly { run: XmlElement }[]): string =>
  runs
    .flatMap(({ run }) => childElements(run))
    .map((e) => (e.name === "w:tab" ? "\t" : e.name === "w:t" ? textOf(e) : ""))
    .join("");

/** The look the new words of a paragraph take: that of most of the old ones; bold, italic and underlined only when all were. */
function lookOf(olds: readonly { run: XmlElement; isLink: boolean }[], isPlain: boolean): XmlElement[] {
  const said = olds.filter(({ run }) => wordsIn(run).trim());
  const texts = said.some(({ isLink }) => !isLink) ? said.filter(({ isLink }) => !isLink) : said;
  const [longest] = [...texts].sort((a, b) => wordsIn(b.run).length - wordsIn(a.run).length);
  const marks = "rStyle vertAlign highlight rPrChange ins del";
  const dropped = new Set(marks.split(" ").map((name) => `w:${name}`));
  const look = child(longest?.run, "w:rPr");
  const isAll = (name: string): boolean => texts.every(({ run }) => isOn(child(run, "w:rPr"), name));
  // What turns off a mark of the style stays.
  const drop = (name: string): void => void (isOn(look, name) && dropped.add(name).add(`${name}Cs`));
  for (const name of ["w:strike", "w:dstrike"]) drop(name);
  for (const name of ["w:b", "w:i"]) if (!isPlain || !isAll(name)) drop(name);
  if (!isAll("w:u")) drop("w:u");
  return childElements(look).filter(
    ({ name, attributes }) => !dropped.has(name) && attributes["w:ascii"] !== SYMBOLS,
  );
}

/** What the new words of a paragraph left without a place: notes, kept at its end, and what is gone. */
export interface Lost {
  notes: string[];
  things: Set<string>;
}

/** Rewrites a paragraph; `lost` receives what the new words left without a place. */
export function rewriteParagraph(
  paragraph: XmlElement,
  runs: readonly Run[],
  words: Words,
  lost: Lost = { notes: [], things: new Set() },
): void {
  const olds = [...runsIn(paragraph)];
  const isPlain = runs.every((run) => !run.bold && !run.italic);
  const { called, objects, isBefore } = keptIn(paragraph);
  // A text that starts with a tab does it for its first line to stand apart.
  const [, tabs = ""] = /^(\t+)\S/u.exec(textWithTabs(olds)) ?? [];
  const isApart = tabs !== "" && !runs[0]?.text.startsWith("\t");
  const writer = new TextWriter({ ...words, worn: lookOf(olds, isPlain), called });
  const said = isApart ? [{ text: tabs }, ...runs] : runs;
  const [standing, used] = [standingIn(paragraph), new Set<Standing>()];
  const written = relink(writer.runs(said), standing, used);
  for (const one of standing) if (one.thing && !used.has(one)) lost.things.add(one.thing);
  if ([...descendants(paragraph, ["w:ins", "w:del"])].length > 0) lost.things.add("the tracked changes");
  for (const [id, mark] of called)
    if (!runs.some((run) => run.note === id)) {
      lost.notes.push(id);
      written.push(mark);
    }
  const all = childElements(paragraph);
  const isComment = ({ name }: XmlElement): boolean => name === "w:commentReference";
  paragraph.children = [
    ...all.filter(({ name }) => name === "w:pPr"),
    ...all.filter(({ name }) => STARTS.test(name)),
    ...(isBefore ? objects : []),
    ...written,
    ...(isBefore ? [] : objects),
    ...all.filter(({ name }) => ENDS.test(name)),
    ...olds.filter(({ run }) => childElements(run).some(isComment)).map(({ run }) => only(run, isComment)),
  ];
}

/** A copy of an element to write in: what names the first one, was said of it, or is not its words, is not copied. */
export function copyOf(element: XmlElement): XmlElement {
  const copy = structuredClone(element);
  const strip = (parent: XmlElement): void => {
    for (const name of ["w14:paraId", "w14:textId"]) delete parent.attributes[name];
    removeChildren(
      parent,
      (e) =>
        STARTS.test(e.name) ||
        ENDS.test(e.name) ||
        isNote(e) ||
        isThing(e) ||
        e.name === "w:tbl" ||
        child(e, "w:commentReference") !== undefined,
    );
    for (const inside of childElements(parent)) strip(inside);
  };
  strip(copy);
  return copy;
}

/** A copy of an element with all it holds, but for the names and the comments that can only be once. */
export function replicaOf(element: XmlElement, { next }: { next: () => number }): XmlElement {
  const copy = structuredClone(element);
  for (const one of [copy, ...descendants(copy)]) {
    for (const name of ["w14:paraId", "w14:textId"]) delete one.attributes[name];
    if (one.name === "wp:docPr") one.attributes["id"] = String(next());
    if (one.name === "w:sdtPr") removeChildren(one, ({ name }) => name === "w:id");
    removeChildren(
      one,
      (e) => STARTS.test(e.name) || ENDS.test(e.name) || child(e, "w:commentReference") !== undefined,
    );
  }
  return copy;
}

/** Rewrites the text of a cell, a paragraph for each line: one more looks like the last there was. */
export function rewriteLines(cell: XmlElement, lines: readonly string[], words: Words, lost?: Lost): void {
  const olds = [...held(cell, "w:p")];
  const last = olds.at(-1);
  const model = last ? copyOf(last.element) : x("w:p");
  const wanted = lines.length > 0 ? lines : [""];
  for (const [i, line] of wanted.entries()) {
    const known = olds[i]?.element;
    const paragraph = known ?? copyOf(model);
    if (!known) (last?.parent ?? cell).children.push(paragraph);
    rewriteParagraph(paragraph, inlineRuns(line), words, lost);
  }
  for (const { element, parent } of olds.slice(wanted.length)) removeChildren(parent, (e) => e === element);
  // A cell ends with a paragraph, even after a table.
  if (childElements(cell).at(-1)?.name === "w:tbl") cell.children.push(x("w:p", null, child(model, "w:pPr")));
}
