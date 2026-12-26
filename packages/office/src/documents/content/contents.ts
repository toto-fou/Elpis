// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/contents.ts — the table of contents of a document: found, made, and written again when its headings change. */
import {
  child,
  childElements,
  descendants,
  isElement,
  path,
  removeChildren,
  textOf,
  x,
} from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { fold } from "../../input/fields";
import { paragraphProperties, putFirst } from "../design/look";
import type { WordFile } from "../document";
import { fieldsIn, shownText } from "./fields";
import { field, textElements } from "./text";

interface Heading {
  paragraph: XmlElement;
  /** From 1; 0 for the title of the document. */
  level: number;
  text: string;
}

/** The styles a table of contents lists beside the headings, with their levels: \\t "Appendix,1". */
function stylesIn(instruction: string): Map<string, number> {
  const [, given = ""] = /\\t\s+"([^"]*)"/iu.exec(instruction) ?? [];
  return new Map(
    [...given.matchAll(/([^,;]+)[,;]\s*(\d)/gu)].map(([, name = "", level]) => [fold(name), Number(level)]),
  );
}

function* headingsOf(document: WordFile, listed: ReadonlyMap<string, number>): Generator<Heading> {
  const { styles } = document;
  for (const { element } of document.blocks()) {
    const level =
      element.name === "w:p" ? (listed.get(fold(styles.nameFor(element))) ?? styles.levelOf(element)) : null;
    const text = level === null ? "" : shownText(element).trim();
    if (level !== null && text) yield { paragraph: element, level, text };
  }
}

const mark = (type: string): XmlElement => x("w:r", null, x("w:fldChar", { "w:fldCharType": type }));
/** What a field in several runs starts with: what follows is the text it shows. */
const opening = (instruction: string): XmlElement[] => [
  mark("begin"),
  x("w:r", null, x("w:instrText", { "xml:space": "preserve" }, instruction)),
  mark("separate"),
];

/** A table of contents still empty: its entries are written before the file is. */
export function contentsElement(
  document: WordFile,
  title: string,
  depth: number,
  newPage: boolean,
): XmlElement {
  const { styles, theme } = document;
  const look = { style: styles.id("TOCHeading"), newPage: newPage || undefined };
  const heading = x("w:p", null, paragraphProperties(look, theme), x("w:r", null, x("w:t", null, title)));
  const instruction = ` TOC \\o "1-${depth}" \\h \\z \\u `;
  return x(
    "w:sdt",
    null,
    x(
      "w:sdtPr",
      null,
      x("w:docPartObj", null, x("w:docPartGallery", { "w:val": "Table of Contents" }), x("w:docPartUnique")),
    ),
    x("w:sdtContent", null, heading, x("w:p", null, opening(instruction), mark("end"))),
  );
}

/** A table of contents: what holds its paragraphs, the first and the last of them. */
interface Contents {
  parent: XmlElement;
  from: number;
  to: number;
  instruction: string;
}

/** The tables of contents and the lists of figures of a document, to the paragraph that ends their field; one with other words in its paragraphs is left as it is. */
export function* contentsIn(document: WordFile): Generator<Contents> {
  let [depth, isShown] = [0, false];
  let found: Contents | null = null;
  for (const { element, parent } of document.blocks()) {
    if (element.name !== "w:p") continue;
    const at = parent.children.indexOf(element);
    let hasOthers = false;
    for (const part of descendants(element, ["w:fldChar", "w:instrText", "w:t"])) {
      const type = part.attributes["w:fldCharType"];
      if (part.name === "w:t") hasOthers ||= depth === 0 && textOf(part).trim() !== "";
      else if (part.name === "w:instrText") {
        if (found && depth === 1 && !isShown) found.instruction += textOf(part);
      } else if (type === "begin") {
        if (depth === 0) [found, isShown] = [{ parent, from: at, to: at, instruction: "" }, false];
        depth += 1;
      } else if (type === "separate") isShown ||= depth === 1;
      else depth = Math.max(0, depth - 1);
    }
    if (hasOthers || found?.parent !== parent) found = null;
    if (found === null || depth > 0) continue;
    if (/^\s*TOC\b/iu.test(found.instruction)) yield { ...found, to: at };
    found = null;
  }
}

/** The table of contents that follows the headings: a list of figures, or of a part of the text, has none to follow. */
const mainContents = (document: WordFile): Contents | undefined =>
  [...contentsIn(document)].find(({ instruction }) => !/\\[abc]\b/iu.test(instruction));

/** The field of an entry another program left without its page. */
const emptyPage = (link: XmlElement): ReturnType<typeof fieldsIn>[number] | undefined =>
  fieldsIn(link).find(
    ({ start, texts, instruction }) =>
      start.name === "w:fldChar" && /^\s*PAGEREF\b/iu.test(instruction) && !texts.map(textOf).join("").trim(),
  );

/** The entries whose page is written here: not those of Word, nor of a table that shows none. */
function entriesIn(document: WordFile): XmlElement[] {
  const contents = mainContents(document);
  if (contents === undefined || /\\n\b/iu.test(contents.instruction)) return [];
  return contents.parent.children
    .slice(contents.from, contents.to + 1)
    .filter(isElement)
    .flatMap((paragraph) => [...descendants(paragraph, "w:hyperlink")])
    .filter(
      (link) =>
        childElements(link, "w:fldSimple").length > 0 ||
        emptyPage(link) !== undefined ||
        [...descendants(link, ["w:instrText", "w:tab"])].length === 0,
    );
}

/** Whether pages go in the table of contents of a document: not in one that counts them from another number. */
export const hasPagesToWrite = (document: WordFile): boolean =>
  entriesIn(document).length > 0 &&
  ![...descendants(document.body, "w:pgNumType")].some((e) => e.attributes["w:start"]);

/** The end of an entry: its page, that Word computes. */
const pageField = (target: string, page: string): XmlElement[] => [
  x("w:r", null, x("w:tab")),
  field(`PAGEREF ${target} \\h`, page),
];

/** Writes the page of each heading in the table of contents; says whether one changed. */
export function writePages(document: WordFile, places: ReadonlyMap<string, number>): boolean {
  let isChanged = false;
  for (const link of entriesIn(document)) {
    const target = link.attributes["w:anchor"] ?? "";
    const page = places.get(target);
    const [known] = childElements(link, "w:fldSimple");
    if (!page || (known && textOf(known) === String(page))) continue;
    const [shown] = known ? descendants(known, "w:t") : [];
    const empty = emptyPage(link);
    isChanged = true;
    if (shown) shown.children = [String(page)];
    else if (empty) {
      const [from = 0, to = 0] = [empty.start, empty.end].map((mark) =>
        link.children.findIndex((run) => isElement(run) && run.children.includes(mark)),
      );
      link.children.splice(from, to - from + 1, field(`PAGEREF ${target} \\h`, String(page)));
    } else link.children.push(...pageField(target, String(page)));
  }
  if (isChanged) document.edit();
  return isChanged;
}

/** The headings of a document, as its table of contents tells them. */
export const planOf = (document: WordFile): string =>
  JSON.stringify(
    [...headingsOf(document, stylesIn(mainContents(document)?.instruction ?? ""))].map(({ level, text }) => [
      level,
      text,
    ]),
  );

/** The hidden bookmark a table of contents leads to, added to a heading that has none. */
function targetOf(document: WordFile, { paragraph }: Heading): string {
  const known = childElements(paragraph, "w:bookmarkStart").find((b) =>
    b.attributes["w:name"]?.startsWith("_Toc"),
  );
  if (known) return known.attributes["w:name"] ?? "";
  const id = document.next("w:bookmarkStart");
  const name = `_Toc${String(id).padStart(9, "0")}`;
  putFirst(paragraph, x("w:bookmarkStart", { "w:id": id, "w:name": name }));
  paragraph.children.push(x("w:bookmarkEnd", { "w:id": id }));
  return name;
}

/** The level of an entry, its text and its page, without the number of its heading. */
function readEntry(document: WordFile, paragraph: XmlElement): { level: number; text: string; page: string } {
  const pieces = [...descendants(paragraph, ["w:t", "w:tab"])]
    .map((e) => (e.name === "w:t" ? textOf(e) : e.attributes["w:val"] ? "" : "\t"))
    .join("")
    .split("\t");
  const hasPage = pieces.length > 1 && /^[\s\divxlc]*$/iu.test(pieces.at(-1) ?? "");
  const page = hasPage ? (pieces.pop() ?? "").trim() : "";
  return {
    level: Number(/^toc (\d)$/iu.exec(document.styles.nameFor(paragraph))?.[1] ?? 1),
    text: pieces
      .slice(pieces.length > 1 ? 1 : 0)
      .join("")
      .trim(),
    page,
  };
}

/** The look of an entry, without the end of a section it may hold. */
function lookOf(paragraph: XmlElement): XmlElement | undefined {
  const look = structuredClone(child(paragraph, "w:pPr"));
  if (look) removeChildren(look, ({ name }) => name === "w:sectPr");
  return look;
}

/** Writes the entries of the table of contents again; those that stay keep their page until Word counts them. */
export function refreshContents(document: WordFile): void {
  document.edit();
  const contents = mainContents(document);
  if (contents === undefined) return;
  const { parent, from, to, instruction } = contents;
  const listed = stylesIn(instruction);
  const isBare = listed.size > 0 && !/\\[ou]\b/iu.test(instruction);
  const [, low = "1", high = isBare ? "0" : "3"] = /\\o\s+"(\d)-(\d)"/iu.exec(instruction) ?? [];
  const headings = [...headingsOf(document, listed)].filter(
    ({ level, paragraph }) =>
      listed.has(fold(document.styles.nameFor(paragraph))) || (level >= Number(low) && level <= Number(high)),
  );
  const paragraphs = parent.children.slice(from, to + 1).filter(isElement);
  const entries = paragraphs
    .map((paragraph) => ({ paragraph, ...readEntry(document, paragraph) }))
    .filter((e) => e.text);
  // The number of a heading is not in its text.
  let isKnown = !headings.some(({ paragraph }) => document.styles.listOf(paragraph));
  const written = headings.map((heading): XmlElement => {
    const { level, text } = heading;
    const target = targetOf(document, heading);
    const known = entries.find((e) => e.text === text);
    const page = known?.page ?? "";
    if (!page) isKnown = false;
    const model = known?.paragraph ?? entries.find((e) => e.level === level)?.paragraph;
    const look =
      (model && lookOf(model)) ??
      paragraphProperties({ style: document.styles.id(`TOC${Math.min(level, 3)}`) }, document.theme);
    return x(
      "w:p",
      null,
      look,
      x("w:hyperlink", { "w:anchor": target, "w:history": 1 }, [
        x("w:r", null, textElements(text)),
        ...(page ? pageField(target, page) : []),
      ]),
    );
  });
  if (written.length === 0) written.push(x("w:p"));
  const [first, last] = [written[0], written.at(-1)];
  if (first) putFirst(first, ...opening(instruction));
  // The end of a section, or of a page, that the last paragraph held.
  const old = paragraphs.at(-1);
  const breaks = old ? [...descendants(old, "w:br")].filter((e) => e.attributes["w:type"] === "page") : [];
  if (old && (breaks.length > 0 || path(old, "w:pPr", "w:sectPr")))
    written.push(x("w:p", null, child(old, "w:pPr"), mark("end"), x("w:r", null, breaks)));
  else last?.children.push(mark("end"));
  parent.children.splice(from, to - from + 1, ...written);
  if (!isKnown) document.configure(x("w:updateFields", { "w:val": "true" }));
}
