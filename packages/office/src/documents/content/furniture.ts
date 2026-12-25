// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/furniture.ts — what stands around the text of each page: a header, a footer with the number of the page, a word written across. */
import type { Context } from "../../input/context";
import type { Notes } from "../../input/fields";
import { child, childElements, descendants, removeChildren, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inlineRuns } from "../../text/inline";
import type { Run } from "../../text/inline";
import { labels } from "../../text/language";
import type { Language } from "../../text/language";
import { replaceAcross } from "../../text/replace";
import { paragraphProperties } from "../design/look";
import type { ParagraphLook } from "../design/look";
import { WORDML } from "../design/parts";
import { pageOf, textWidth } from "../document";
import type { WordFile } from "../document";
import { fieldsIn } from "./fields";
import { readPictures } from "./pictures";
import type { Pictures } from "./pictures";
import { rewriteTexts } from "./replacing";
import { rewriteParagraph } from "./rewriting";
import { APART, isObject, runsIn, wordsIn } from "./runs";
import { putInSection } from "./sections";
import { field, textElements, TextWriter } from "./text";
import { watermarkRun } from "./watermark";

type Kind = "header" | "footer";
/** The pages a header is for: all, the first of a section, the even ones. */
type Pages = "default" | "first" | "even";
/** Those of the text itself, a first page being apart. */
const USUAL = ["default", "even"] as const;

/** What is asked; what is not stays as it is. */
interface Furniture {
  header?: string | undefined;
  footer?: string | undefined;
  /** The number of the page, at the right of the footer. */
  numbered?: boolean | undefined;
  watermark?: string | undefined;
}

const REFERENCE = /^w:(?:header|footer)Reference$/u;
const referencesOf = (section: XmlElement, kind: Kind): XmlElement[] =>
  childElements(section, `w:${kind}Reference`);

const isFor =
  (pages: Pages) =>
  ({ attributes }: XmlElement): boolean =>
    attributes["w:type"] === pages;

function setReference(section: XmlElement, kind: Kind, pages: Pages, id: string): void {
  const name = `w:${kind}Reference`;
  removeChildren(section, (e) => e.name === name && isFor(pages)(e));
  const last = childElements(section).filter((e) => REFERENCE.test(e.name)).length;
  section.children.splice(last, 0, x(name, { "w:type": pages, "r:id": id }));
}

/** {PAGE} and {NUMPAGES} in the words of a header or a footer are the numbers Word computes, in the look of these words. */
const withNumbers = (run: XmlElement): XmlElement[] => {
  if (run.name === "w:hyperlink") return [{ ...run, children: childElements(run).flatMap(withNumbers) }];
  if (run.name !== "w:r" || !/\{(?:PAGE|NUMPAGES)\}/u.test(textOf(run))) return [run];
  const look = child(run, "w:rPr") ?? null;
  return childElements(run)
    .filter((e) => e !== look)
    .flatMap((e) => {
      if (e.name !== "w:t") return [x("w:r", null, look, e)];
      const parts = textOf(e).split(/\{(PAGE|NUMPAGES)\}/u);
      return parts.flatMap((part, i) => {
        if (i % 2 === 1) return [field(part, "1", look)];
        return part ? [x("w:r", null, look, textElements(part))] : [];
      });
    });
};

const isNumbered = (root: XmlElement): boolean =>
  fieldsIn(root).some(({ instruction }) => /^\s*PAGE\b/iu.test(instruction));

/** Stands for a number of pages in the words around it. */
const NUMBER = "\ue000";
const PAGE = String.raw`\b(?:pages?|pg|p|p[aá]g(?:ina)?|seite|side|sida|strona)\b\.?`;
const SAID = String.raw`(?:${PAGE}\s*(?:[|:]|n[°ºo]\.?|nr\.?)?\s*)?${NUMBER}(?:\s*(?:/|\||-|of|sur|von|van|de|di|su|av|af|z)?\s*${NUMBER})?(?:\s*\|\s*${PAGE})?`;
/** A number of pages with its own words, and the sign that parts it from what stands beside: "Page 3 of 10", " · 3", "- 3 -". */
const NUMBERED = new RegExp(
  String.raw`^[\s(–—-]*${SAID}[\s)]*[-–—|·•,]?\s*|\s*[-–—|·•,]?[\s(]*${SAID}\)?`,
  "giu",
);

/** Takes the numbers of the pages off, with the words that say them: what stands beside them stays. */
function dropNumbers(root: XmlElement): void {
  for (const paragraph of descendants(root, "w:p")) {
    const runs = [...runsIn(paragraph)].map(({ run }) => run);
    let isCounted = false;
    for (const { start, end, depth, instruction } of fieldsIn(paragraph)) {
      isCounted ||= /^\s*(?:PAGE|NUMPAGES|SECTIONPAGES)\b/iu.test(instruction);
      // One that computes with the number of the page goes whole: "{ = { PAGE } - 1 }".
      if (depth > 0) continue;
      const isOwn = start.name === "w:fldSimple" || runs.some((run) => run.children.includes(start));
      const isNumber = isCounted && isOwn;
      isCounted = false;
      if (!isNumber) continue;
      let isInside = false;
      for (const run of start === end ? [] : runs)
        removeChildren(run, (e) => {
          const isGone = isInside && e.name !== "w:rPr";
          if (e === start || e === end) isInside = e === start;
          return isGone;
        });
      const sign = x("w:t", null, NUMBER);
      Object.assign(start, start === end ? x("w:r", null, sign) : sign);
    }
  }
  rewriteTexts(
    root,
    (pieces) => replaceAcross(pieces, NUMBERED, () => ""),
    () => false,
  );
}

/** Whether a drawing only frames words, which are those of the header: a box without a picture. */
const isWordBox = (drawing: XmlElement): boolean =>
  [...descendants(drawing, "w:txbxContent")].some((box) => textOf(box).trim()) &&
  [...descendants(drawing, ["pic:pic", "v:imagedata"])].length === 0;

/** The first page is a cover: it has no header nor footer, but those a template made for it. */
export function setCoverApart(document: WordFile): void {
  const [section] = descendants(document.edit(), "w:sectPr");
  if (!section) return;
  putInSection(section, x("w:titlePg"));
  if (!referencesOf(section, "header").some(isFor("first")))
    setReference(section, "header", "first", addPart(document, "header"));
}

/** Adds a header or a footer to the file; returns what a section names it by. */
function addPart(
  { file, main, styles, theme }: WordFile,
  kind: Kind,
  look: ParagraphLook = {},
  words?: (part: string) => readonly XmlElement[],
): string {
  const root = x(`w:${kind === "header" ? "hdr" : "ftr"}`);
  // The part is there before its words: its links are its own.
  const part = file.set(file.free(`word/${kind}{n}.xml`), root, `${WORDML}${kind}+xml`);
  const style = styles.id(kind === "header" ? "Header" : "Footer");
  file
    .edit(part)
    .children.push(x("w:p", null, paragraphProperties({ style, ...look }, theme), words?.(part)));
  return file.relate(main, kind, part);
}

/** The headers and the footers of a document, by the sections they are for. */
class Surroundings {
  private readonly document: WordFile;
  private readonly language: Language;
  private readonly sections: readonly XmlElement[];
  private readonly pictures: Pictures;
  private readonly notes: Notes;

  constructor(document: WordFile, language: Language, pictures: Pictures, notes: Notes) {
    this.pictures = pictures;
    this.document = document;
    this.language = language;
    this.notes = notes;
    this.sections = [...descendants(document.edit(), "w:sectPr")];
  }

  private write(text: readonly Run[], part: string): XmlElement[] {
    const { document, language, pictures } = this;
    return new TextWriter({ document, language, pictures }, part).runs(text).flatMap(withNumbers);
  }

  /** Gives other words to what holds a drawing, a logo or a watermark, which stays; returns the places that have none. */
  private reword(kind: Kind, runs: readonly Run[]): { section: XmlElement; pages: Pages }[] {
    const { document, language, pictures } = this;
    const { file, main } = document;
    // An empty text takes a logo away, not what is written across the page.
    const things = runs.some(({ text }) => text) ? ["w:drawing", "w:pict", "w:object"] : ["v:textpath"];
    const holds = (part: string): boolean =>
      [...descendants(file.xml(part), things)].some((thing) => !isWordBox(thing));
    const parts = this.partsOf(kind, ...USUAL).filter(holds);
    for (const part of parts) {
      const root = file.edit(part);
      for (const run of [...descendants(root, "w:r")]) removeChildren(run, isWordBox);
      const boxes = [...descendants(root, "w:txbxContent")].flatMap((box) => [...descendants(box, "w:p")]);
      for (const inside of boxes) rewriteParagraph(inside, [], { document, language, pictures, part });
      const all = [...descendants(root, "w:p", ({ name }) => !APART.test(name))];
      const olds = all.filter((p) => [...runsIn(p)].some(({ run }) => wordsIn(run).trim()));
      const place =
        olds.find((p) => ![...runsIn(p)].some(({ run }) => isObject(run))) ?? olds[0] ?? all.at(-1);
      for (const paragraph of new Set([...olds, ...(place ? [place] : [])])) {
        rewriteParagraph(paragraph, paragraph === place ? runs : [], { document, language, pictures, part });
        paragraph.children = childElements(paragraph).flatMap(withNumbers);
      }
    }
    const last = new Map<Pages, string | undefined>();
    return this.sections.flatMap((section) =>
      USUAL.flatMap((pages) => {
        const own = referencesOf(section, kind).find(isFor(pages));
        if (own) last.set(pages, file.related(main, own.attributes["r:id"]));
        // Even pages are apart only where the document has them so.
        const isMissing = last.has(pages) ? !parts.includes(last.get(pages) ?? "") : pages === "default";
        return isMissing ? [{ section, pages }] : [];
      }),
    );
  }

  private partsOf(kind: Kind, ...pages: readonly Pages[]): string[] {
    const { file, main } = this.document;
    const named = this.sections.flatMap((section) => referencesOf(section, kind));
    const wanted = named.filter((e) => pages.includes(e.attributes["w:type"] as Pages));
    return [...new Set(wanted.flatMap((e) => file.related(main, e.attributes["r:id"]) ?? []))];
  }

  /** Whether one of these parts says the number of its page. */
  private isNumbered(parts: readonly string[]): boolean {
    return parts.some((part) => isNumbered(this.document.file.xml(part)));
  }

  /** Writes a header; a first page apart keeps its own. */
  header(text: string, numbered: boolean | undefined): void {
    const { document } = this;
    const runs = inlineRuns(text);
    if (
      numbered === undefined &&
      !text.includes("{PAGE}") &&
      this.isNumbered(this.partsOf("header", ...USUAL))
    )
      this.notes.warn(
        "header: the number of the page went with the old one; {PAGE} in 'header' writes it there, page_numbers=true in the footer",
      );
    const places = this.reword("header", runs);
    if (places.length === 0) return;
    const rule = { borders: { bottom: { color: document.theme.rule, width: 0.5, space: 4 } } };
    const id = addPart(document, "header", text ? rule : {}, (part) => this.write(runs, part));
    for (const { section, pages } of places) setReference(section, "header", pages, id);
  }

  /** Takes the numbers of the pages off, wherever they are. */
  unnumber(): void {
    const parts = (["header", "footer"] as const).flatMap((kind) => this.partsOf(kind, ...USUAL, "first"));
    for (const part of parts) dropNumbers(this.document.file.edit(part));
    if (this.isNumbered(parts))
      this.notes.warn(
        "page_numbers: a number stays, in a field cut in two; 'footer' or 'header' writes it anew",
      );
  }

  footer(text: string | undefined, numbered: boolean | undefined): void {
    const { document } = this;
    const { file } = document;
    const known = this.partsOf("footer", ...USUAL);
    const wasNumbered = this.isNumbered(known);
    const { page, of } = labels(this.language);
    const number = { text: `${page} {PAGE} ${of} {NUMPAGES}` };
    if (text !== undefined || (numbered && known.length === 0)) {
      const isLast = (numbered ?? wasNumbered) && !text?.includes("{PAGE}");
      this.newFooter([...inlineRuns(text ?? ""), ...(isLast ? [{ text: "\t" }, number] : [])]);
    } else if (numbered && !wasNumbered)
      for (const part of known) {
        const look = { style: document.styles.id("Footer"), align: "right" } as const;
        const words = this.write([number], part);
        file.edit(part).children.push(x("w:p", null, paragraphProperties(look, document.theme), words));
      }
  }

  /** The page number stands at the right of the text: a page turned has a footer of its own. */
  private newFooter(runs: readonly Run[]): void {
    const known = new Map<number, string>();
    for (const { section, pages } of this.reword("footer", runs)) {
      const at = Math.round(textWidth(pageOf(section)));
      const look: ParagraphLook = { tabs: [{ at, kind: "right" }] };
      const id = known.get(at) ?? addPart(this.document, "footer", look, (part) => this.write(runs, part));
      known.set(at, id);
      setReference(section, "footer", pages, id);
    }
  }

  watermark(text: string): void {
    const { document, sections } = this;
    const { file } = document;
    const [first] = sections;
    if (text && first && !referencesOf(first, "header").some(isFor("default")))
      setReference(first, "header", "default", addPart(document, "header"));
    const usual = this.partsOf("header", ...USUAL);
    for (const [i, part] of this.partsOf("header", ...USUAL, "first").entries()) {
      const root = file.edit(part);
      for (const paragraph of descendants(root, "w:p"))
        removeChildren(paragraph, (e) => [...descendants(e, "v:textpath")].length > 0);
      // The header of a cover is empty: nothing is written across it.
      const isCover = textOf(root).trim() === "" && !usual.includes(part);
      const [paragraph] = descendants(root, "w:p");
      if (text && paragraph && !isCover) paragraph.children.push(watermarkRun(document, text, i + 1));
    }
  }
}

/** Puts what is asked around the text of the pages. */
export async function furnish(
  document: WordFile,
  asked: Furniture,
  language: Language,
  context: Pick<Context, "picture">,
  notes: Notes,
): Promise<void> {
  const { header, footer, numbered, watermark } = asked;
  const pictures = await readPictures([header ?? "", footer ?? ""], context, notes);
  const around = new Surroundings(document, language, pictures, notes);
  // First: what is asked anew may say the number.
  if (numbered === false) around.unnumber();
  if (header !== undefined) around.header(header, numbered);
  around.footer(footer, numbered);
  if (watermark !== undefined) around.watermark(watermark);
}
