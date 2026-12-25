// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/text.ts — the words of a paragraph as Word stores them: runs of one look, links, notes at the foot of the page, references to a figure. */
import { fold } from "../../input/fields";
import { child, put, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Run } from "../../text/inline";
import type { Language } from "../../text/language";
import { lengthOf } from "../../text/markdown";
import { typeset } from "../../text/typography";
import type { WordFile } from "../document";
import { PARAGRAPH_ORDER, paragraphProperties, SYMBOLS, textProperties } from "../design/look";
import type { ParagraphLook, TextLook } from "../design/look";
import { partOf } from "../design/parts";
import { pictureRun } from "./figure";
import type { Pictures } from "./pictures";

/** Order of the properties of a text. */
const TEXT_ORDER =
  "rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath"
    .split(" ")
    .map((name) => `w:${name}`);

/** The bookmark of what a label or a heading names: hidden, as it starts with a line. */
export function bookmarkOf(label: string): string {
  const name = `_${fold(label)}`;
  if (name.length <= 40) return name;
  // Word takes 40 signs: what is cut off still tells two names apart.
  const sum = [...name].reduce((total, sign) => (total * 31 + (sign.codePointAt(0) ?? 0)) % 36 ** 6, 7);
  return `${name.slice(0, 33)}_${sum.toString(36)}`;
}

/** The name an address inside the document leads to. */
function nameIn(link: string): string {
  try {
    return decodeURIComponent(link.slice(1));
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    return link.slice(1);
  }
}

/** A text as the content of a run: its line breaks and tabs are elements. */
export const textElements = (text: string): XmlElement[] =>
  text
    .split(/([\n\t])/u)
    .filter(Boolean)
    .map((piece) =>
      piece === "\n"
        ? x("w:br")
        : piece === "\t"
          ? x("w:tab")
          : x("w:t", /^\s|\s$|\s\s/u.test(piece) ? { "xml:space": "preserve" } : null, piece),
    );

/** A field Word computes, with the text it shows until then. */
export const field = (instruction: string, shown: string, properties: XmlElement | null = null): XmlElement =>
  x("w:fldSimple", { "w:instr": ` ${instruction} ` }, x("w:r", null, properties, x("w:t", null, shown)));

export interface Words {
  document: WordFile;
  language: Language;
  /** The part they go in, when it is not the document. */
  part?: string;
  /** What every word gets beyond its marks; by default, what the file writes in such a paragraph. */
  worn?: readonly XmlElement[];
  /** The marks of the notes a paragraph calls already. */
  called?: ReadonlyMap<string, XmlElement>;
  /** The pictures its lines may hold. */
  pictures?: Pictures;
  /** The text of a note, by the name the content gives it. */
  noteOf?: (id: string) => readonly Run[] | undefined;
  /** Whether a figure, a table or a heading has this name: a link to nothing is a text. */
  isNamed?: (label: string) => boolean;
}

/** A picture in a line, when nothing says how wide: no higher than this, in points. */
const PICTURE_HEIGHT = 42;

/** The part of the notes at the foot of the pages; a new one says first what stands above them. */
function notesPart(document: WordFile): string {
  const { file, main, theme } = document;
  const known = file.first(main, "footnotes");
  if (known !== undefined) return known;
  const lines = ["separator", "continuationSeparator"].map((name, i) =>
    x(
      "w:footnote",
      { "w:type": name, "w:id": i - 1 },
      x("w:p", null, paragraphProperties({ after: 0, line: 1 }, theme), x("w:r", null, x(`w:${name}`))),
    ),
  );
  const part = partOf(file, main, "footnotes", () => x("w:footnotes", null, lines));
  document.configure(
    x("w:footnotePr", null, x("w:footnote", { "w:id": -1 }), x("w:footnote", { "w:id": 0 })),
  );
  return part;
}

/** Writes words in a part: the document, or its notes. */
export class TextWriter {
  readonly words: Words;
  private readonly part: string;

  constructor(words: Words, part = words.part ?? words.document.main) {
    this.words = words;
    this.part = part;
  }

  /** The properties of a run: those asked, then those the file writes in every run of such a paragraph. */
  private properties(look: TextLook, around: ParagraphLook): XmlElement | null {
    const { document, worn = document.habits.of(around).words } = this.words;
    const properties = textProperties(look, document.theme);
    if (worn.length === 0) return properties;
    const all = properties ?? x("w:rPr");
    for (const own of worn)
      // A character style says its font, its colour and its line itself.
      if (!child(all, own.name) && !(look.style && /^w:(?:rFonts|color|u)$/u.test(own.name)))
        put(all, own, TEXT_ORDER);
    return all;
  }

  private run(run: Run, base: TextLook, around: ParagraphLook): XmlElement {
    const { document, language, pictures } = this.words;
    const picture = run.picture && pictures?.get(run.picture.path);
    if (picture) {
      const { room = Infinity } = around;
      const width = lengthOf(run.picture?.width ?? "", Number.isFinite(room) ? room : 0);
      const box = {
        width: Math.min(room, width ?? picture.width * 0.75),
        height: width ? Infinity : PICTURE_HEIGHT,
      };
      return pictureRun(document, picture, run.text, box, this.part);
    }
    const { styles } = document;
    const look: TextLook = {
      ...base,
      ...(run.bold ? { bold: true } : {}),
      ...(run.italic ? { italic: !base.italic } : {}),
      ...(run.strike ? { strike: true } : {}),
      ...(run.underline ? { underline: true } : {}),
      ...(run.highlight ? { highlight: true } : {}),
      ...(run.raised ? { raised: run.raised } : {}),
      ...(run.symbol ? { font: { name: SYMBOLS } } : {}),
      ...(run.code ? { style: styles.id("InlineCode") } : {}),
      ...(run.link ? { style: styles.id("Hyperlink") } : {}),
    };
    const text = (run.code ?? run.literal) ? run.text : typeset(run.text, language);
    return x("w:r", null, this.properties(look, around), textElements(text));
  }

  /** A mark in the text, and its note at the foot of the page. */
  private note(runs: readonly Run[]): XmlElement {
    const { document } = this.words;
    const { file, styles } = document;
    const part = notesPart(document);
    const root = file.edit(part);
    const ids = root.children.map((n) => (typeof n === "string" ? 0 : Number(n.attributes["w:id"] ?? 0)));
    const id = Math.max(0, ...ids) + 1;
    const mark = (content: XmlElement): XmlElement =>
      x("w:r", null, x("w:rPr", null, x("w:rStyle", { "w:val": styles.id("FootnoteReference") })), content);
    const { noteOf: _, worn: __, ...words } = this.words;
    const writer = new TextWriter(words, part);
    const look = { style: styles.id("FootnoteText") };
    root.children.push(
      x(
        "w:footnote",
        { "w:id": id },
        x("w:p", null, [
          paragraphProperties(look, document.theme),
          mark(x("w:footnoteRef")),
          x("w:r", null, x("w:t", { "xml:space": "preserve" }, " ")),
          writer.runs(runs),
        ]),
      ),
    );
    return mark(x("w:footnoteReference", { "w:id": id }));
  }

  /** Runs in a look, for a paragraph; those of one link are in one link. */
  runs(runs: readonly Run[], base: TextLook = {}, around: ParagraphLook = {}): XmlElement[] {
    const { document, called, noteOf, isNamed } = this.words;
    const written: XmlElement[] = [];
    let link: { address: string; element: XmlElement } | undefined;
    for (const run of runs) {
      const known = called?.get(run.note ?? "");
      const note = known || run.note === undefined ? undefined : noteOf?.(run.note);
      if (known) written.push(known);
      else if (note) written.push(this.note(note));
      else if (run.reference && isNamed?.(run.reference))
        written.push(field(`REF ${bookmarkOf(run.reference)} \\h`, run.text, this.properties(base, around)));
      else if (run.link?.startsWith("#") && !isNamed?.(nameIn(run.link))) {
        const { link: _, ...text } = run;
        written.push(this.run(text, base, around));
      } else if (run.link) {
        if (link?.address !== run.link) {
          const element = x(
            "w:hyperlink",
            run.link.startsWith("#")
              ? { "w:anchor": bookmarkOf(nameIn(run.link)) }
              : { "r:id": document.file.relate(this.part, "hyperlink", run.link, true) },
          );
          link = { address: run.link, element };
          written.push(element);
        }
        link.element.children.push(this.run(run, base, around));
        continue;
      } else written.push(this.run(run, base, around));
      link = undefined;
    }
    return written;
  }

  /** A paragraph around what is written: its look, then what the file writes in every paragraph of its kind. */
  holder(look: ParagraphLook, content: readonly XmlElement[]): XmlElement {
    const { theme, habits } = this.words.document;
    if (look.like) return x("w:p", null, structuredClone(look.like), content);
    const { paragraph } = habits.of(look);
    const properties = paragraphProperties(look, theme) ?? (paragraph.length > 0 ? x("w:pPr") : null);
    for (const own of properties ? paragraph : []) {
      const asked = child(properties ?? undefined, own.name)?.attributes;
      const all = { ...own, attributes: { ...own.attributes, ...asked } };
      if (properties) put(properties, all, PARAGRAPH_ORDER);
    }
    return x("w:p", null, properties, content);
  }

  paragraph(runs: readonly Run[], look: ParagraphLook, base: TextLook = {}): XmlElement {
    return this.holder(look, this.runs(runs, base, look));
  }
}
