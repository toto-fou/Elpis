// SPDX-License-Identifier: MIT
/** packages/office/src/documents/document.ts — a Word document as its body, its styles and its pages; one made elsewhere keeps its look, and what is added to it follows its habits. */
import { onPaper } from "../design/theme";
import type { Theme } from "../design/theme";
import { THEME_TYPE, themePart } from "../design/theme-part";
import { OfficeError } from "../input/error";
import { OfficePackage } from "../ooxml/package";
import { child, childElements, descendants, ensure, isElement, put, removeChildren, x } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import type { Language } from "../text/language";
import { Habits, readLook } from "./design/habits";
import { emptyLine } from "./design/look";
import { fontsPart, partOf, SETTINGS_ORDER, settingsPart, WORDML } from "./design/parts";
import { BODY_SIZE, documentDefaults, plainTable } from "./design/styles";
import { StyleBook } from "./design/stylebook";

const MAIN = "word/document.xml";
const DOCUMENT_TYPE = `${WORDML}document.main+xml`;

/** A page and its margins, in points. */
export interface Page {
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}
export const textWidth = (page: Page): number => page.width - page.left - page.right;

const points = (element: XmlElement | undefined, name: string, missing: number): number => {
  const value = Number(element?.attributes[name]);
  return Number.isFinite(value) && element?.attributes[name] ? Math.abs(value) / 20 : missing;
};

/** The page a section is printed on. */
export function pageOf(section: XmlElement | undefined): Page {
  const [size, margins] = [child(section, "w:pgSz"), child(section, "w:pgMar")];
  return {
    width: points(size, "w:w", 595.3),
    height: points(size, "w:h", 841.9),
    top: points(margins, "w:top", 70.9),
    right: points(margins, "w:right", 70.9),
    bottom: points(margins, "w:bottom", 70.9),
    left: points(margins, "w:left", 70.9),
  };
}

/** A paragraph or a table of the body, and what holds it: the body, or a content control. */
interface Placed {
  element: XmlElement;
  parent: XmlElement;
}

/** What only groups others: a content control, what was added while changes are tracked. */
const HOLDERS = new Set(["w:sdt", "w:sdtContent", "w:customXml", "w:ins", "w:moveTo"]);

/** The elements of these names, whatever groups them. */
export function* held(parent: XmlElement, ...names: string[]): Generator<Placed> {
  for (const element of childElements(parent))
    if (names.includes(element.name)) yield { element, parent };
    else if (HOLDERS.has(element.name)) yield* held(element, ...names);
}

interface Look {
  theme: Theme;
  /** Size of the running text, in points. */
  size: number;
}

export class WordFile {
  readonly file: OfficePackage;
  /** Its document part. */
  readonly main: string;
  /** Made by this engine: all that is added goes by its styles. */
  readonly isOurs: boolean;
  readonly styles: StyleBook;
  private look: Look | undefined;
  private known: Habits | undefined;
  private readonly last = new Map<string, number>();

  private constructor(file: OfficePackage, main: string, look?: Look) {
    this.file = file;
    this.main = main;
    this.look = look;
    this.styles = new StyleBook(file, main, () => ({
      theme: this.theme,
      size: this.size,
      width: textWidth(pageOf(this.section)),
      isOurs: this.isOurs,
    }));
    this.isOurs = look !== undefined || this.styles.named("cover info") !== undefined;
  }

  /** An empty document in our design. */
  static create(given: Theme, language: Language, section: XmlElement, size = BODY_SIZE): WordFile {
    const file = new OfficePackage();
    const theme = onPaper(given);
    file.set(MAIN, x("w:document", null, x("w:body", null, section)), DOCUMENT_TYPE);
    file.relate("", "officeDocument", MAIN);
    const styles = x("w:styles", null, documentDefaults(theme, size, language), plainTable());
    const add = (name: string, content: XmlElement, type = `${WORDML}${name}+xml`, folder = ""): void => {
      file.relate(MAIN, name.replace(/\d$/u, ""), file.set(`word/${folder}${name}.xml`, content, type));
    };
    add("styles", styles);
    add("settings", settingsPart(language));
    add("fontTable", fontsPart(theme));
    add("theme1", themePart(theme), THEME_TYPE, "theme/");
    const document = new WordFile(file, MAIN, { theme, size });
    document.styles.addAll();
    return document;
  }

  static open(bytes: Uint8Array): WordFile {
    const file = OfficePackage.open(bytes);
    const main = file.first("", "officeDocument");
    if (main === undefined || !child(file.xml(main), "w:body"))
      throw new OfficeError("this file is not a Word document", {
        code: "wrong_format",
        fix: "give a .docx, .dotx, .docm or .dotm file",
      });
    return new WordFile(file, main);
  }

  /** The body, to read; to change it, take that of `edit`. */
  get body(): XmlElement {
    return child(this.file.xml(this.main), "w:body") ?? x("w:body");
  }

  edit(): XmlElement {
    return child(this.file.edit(this.main), "w:body") ?? x("w:body");
  }

  /** The properties of the last section, which are those of the document when it has one. */
  get section(): XmlElement {
    return ensure(this.body, "w:sectPr", ["w:sectPr"]);
  }

  /** Its paragraphs and its tables. */
  blocks(): Placed[] {
    return [...held(this.body, "w:p", "w:tbl")];
  }

  /** How this file writes its texts, its lists and its tables: ours are in its styles. */
  get habits(): Habits {
    const read = (): XmlElement[] => (this.isOurs ? [] : this.blocks().map(({ element }) => element));
    return (this.known ??= new Habits(this.styles, read()));
  }

  private get design(): Look {
    return (this.look ??= readLook(this.file, this.main, this.styles, this.habits));
  }
  get theme(): Theme {
    return this.design.theme;
  }
  get size(): number {
    return this.design.size;
  }

  /** A number no other drawing, or bookmark, of the document has. */
  next(kind: "wp:docPr" | "w:bookmarkStart"): number {
    let last = this.last.get(kind);
    if (last === undefined) {
      const key = kind === "wp:docPr" ? "id" : "w:id";
      last = 0;
      for (const { attributes } of descendants(this.file.xml(this.main), kind))
        last = Math.max(last, Number(attributes[key] ?? 0));
    }
    this.last.set(kind, last + 1);
    return last + 1;
  }

  /** Sets one of the settings of the document. */
  configure(setting: XmlElement): void {
    const part = partOf(this.file, this.main, "settings", () => x("w:settings"));
    put(this.file.edit(part), setting, SETTINGS_ORDER);
  }

  /** Empties the document and keeps its design: what a template is for. */
  clear(): void {
    const { file, main, section } = this;
    // How the template looks and writes is learnt from its texts before they go.
    void this.design;
    this.edit().children = [section];
    for (const { id, kind, target } of [...file.relations(main)])
      if (/^(?:comments|people)/u.test(kind)) file.unrelate(main, id);
      else if (kind === "footnotes" || kind === "endnotes")
        removeChildren(file.edit(target), (note) => note.attributes["w:type"] === undefined);
  }

  async save(): Promise<Uint8Array> {
    const body = this.edit();
    // Word opens a document that ends with a table as damaged unless a paragraph follows it.
    const last = body.children.filter(isElement).findLast((e) => e.name !== "w:sectPr");
    if (last?.name === "w:tbl") {
      const { section } = this;
      removeChildren(body, (e) => e === section);
      body.children.push(emptyLine(1), section);
    }
    this.file.tidy(this.main);
    this.file.prune();
    return this.file.write();
  }
}
