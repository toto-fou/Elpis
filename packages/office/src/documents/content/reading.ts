// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/reading.ts — the blocks of a document as an edit takes them back: a line of Markdown, or the rows of a table; what was deleted is left out, a field is what it shows. */
import { readChart } from "../../charts/read";
import { child, childElements, descendants, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { markdownOf, wordsOf } from "../../text/inline";
import type { Run, RunLook } from "../../text/inline";
import { held } from "../document";
import type { WordFile } from "../document";
import { isOn, sectionIn, valueOf } from "../design/look";
import { ListCount } from "../design/numbering";
import { cellsOf, rowsOf } from "./numbered";
import type { Block } from "./numbered";

/** A chart of at most this many values is told whole. */
const VALUES_MOST = 60;
const PAGE_BREAK = "\f";
const CODE = "[code] ";
/** What stands before a paragraph, by the name of its style. */
const KINDS: readonly (readonly [RegExp, string])[] = [
  [/^subtitle$/u, "[subtitle] "],
  [/^caption$/u, "[caption] "],
  [/\bquote$/u, "> "],
  [/^(?:code|source code|html preformatted)$/u, CODE],
];

/** The spaces that keep a number or a sign on its line are read as plain ones. */
const spaced = (text: string): string => text.replace(/[\u00a0\u202f]/gu, " ").trim();
/** Several spaces are one, except in code. */
const plain = (text: string): string => spaced(text).replace(/ {2,}/gu, " ");

/** Reads the blocks of a document from the first: the numbers of its lists are counted on the way. */
export class Reader {
  /** Notes and comments called by what was read, by identifier. */
  readonly notes = new Set<string>();
  readonly comments = new Set<string>();
  private readonly document: WordFile;
  private readonly count: ListCount;

  constructor(document: WordFile) {
    this.document = document;
    this.count = new ListCount(document.styles.numbering);
  }

  /** What a block says: a text, or the rows of a table; nothing for an empty line. */
  describe({ kind, elements }: Block): string | string[][] {
    const [element] = elements;
    if (element === undefined) return "";
    if (kind === "contents") return "[contents]";
    if (kind === "table") return this.rows(element);
    return kind === "callout" ? this.callout(element) : this.line(element);
  }

  rows(table: XmlElement): string[][] {
    return rowsOf(table).map((row) => cellsOf(row).map((cell) => this.cell(cell)));
  }

  /** The paragraphs of a part that stands beside the text: a header, a note. */
  aside(root: XmlElement, part: string): string {
    const lines = [...descendants(root, "w:p")].map((p) => plain(markdownOf(this.runs(p, part))));
    return lines.filter(Boolean).join(" / ");
  }

  /** A text in bold all over, as in a header, is a look and not a mark. */
  private words(paragraph: XmlElement): string {
    const runs = this.runs(paragraph);
    const isLoud = runs.every((run) => run.bold ?? !run.text.trim());
    return plain(markdownOf(isLoud ? runs.map(({ bold: _, ...run }) => run) : runs));
  }

  private cell(cell: XmlElement): string {
    const lines = [...held(cell, "w:p", "w:tbl")].flatMap(({ element }) =>
      element.name === "w:p" ? [this.words(element)] : this.rows(element).map((row) => row.join(" | ")),
    );
    return lines.filter(Boolean).join("\n");
  }

  private callout(table: XmlElement): string {
    const [, name] = /^callout (\w+)$/iu.exec(this.styleOf(table, "w:tblPr", "w:tblStyle")) ?? [];
    const [cell] = rowsOf(table).flatMap(cellsOf);
    const [first = "", ...lines] = [...(cell ? held(cell, "w:p", "w:tbl") : [])].flatMap(({ element }, i) => {
      if (element.name !== "w:p") return this.rows(element).map((row) => row.join(" | "));
      return i === 0 ? [this.words(element)] : [this.line(element)];
    });
    return [`${name ? `[!${name.toUpperCase()}]` : "[box]"} ${first}`, ...lines].filter(Boolean).join("\n");
  }

  private styleOf(element: XmlElement, ...names: string[]): string {
    return this.document.styles.nameOf(valueOf(element, ...names)).toLowerCase();
  }

  /** A paragraph with what says its kind: "## " for a heading, "- " for a point, "[caption] "… */
  private line(paragraph: XmlElement): string {
    const { styles } = this.document;
    const list = styles.listOf(paragraph);
    // A paragraph without words counts too.
    const label = list ? this.count.next(list.id, list.level) : "";
    const level = styles.levelOf(paragraph);
    const style = this.styleOf(paragraph, "w:pPr", "w:pStyle");
    const [, kind = ""] = KINDS.find(([names]) => names.test(style)) ?? [];
    const runs = this.runs(paragraph);
    const isTitle = level !== null || /^\[(?:sub|cap)/u.test(kind);
    const said = isTitle ? wordsOf(runs) : markdownOf(runs);
    const text = (kind === CODE ? spaced : plain)(said.replaceAll(PAGE_BREAK, ""));
    if (!text) {
      if (said.includes(PAGE_BREAK)) return "[page break]";
      return sectionIn(paragraph) ? "[section break]" : "";
    }
    if (level === 0) return `[title] ${text}`;
    const number = label && label !== "•" ? `[${label}] ` : "";
    if (level !== null) return `${"#".repeat(level)} ${number}${text}`;
    if (kind) return kind + text;
    const [box = "", sign] = /^([☐☒☑])\s+/u.exec(text) ?? [];
    if (box) return `- [${sign === "☐" ? " " : "x"}] ${text.slice(box.length)}`;
    if (!list || !label) return text;
    const lead = label === "•" ? "- " : /^\d+[.)]$/u.test(label) ? `${label} ` : number;
    return `${lead === number ? "" : "  ".repeat(list.level)}${lead}${text}`;
  }

  /** The runs of a paragraph of the document, or of another part. */
  runs(paragraph: XmlElement, part = this.document.main): Run[] {
    const runs: Run[] = [];
    const fields: { instruction: string; isShown: boolean }[] = [];
    const say = (text: string, look: RunLook = {}): void => {
      if (text && fields.every((field) => field.isShown)) runs.push({ ...look, text });
    };
    /** The number of a page is not a text: it changes. */
    const show = (field: { instruction: string; isShown: boolean }): void => {
      const [, page] = /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/iu.exec(field.instruction) ?? [];
      if (page) say(`{${page.toUpperCase()}}`);
      field.isShown = !page;
    };
    const readRun = (run: XmlElement, link: string | undefined): void => {
      const look = this.lookOf(child(run, "w:rPr"), link);
      for (const element of childElements(run)) {
        const { name, attributes } = element;
        const id = attributes["w:id"] ?? "";
        const field = fields.at(-1);
        if (name === "w:t") say(textOf(element), look);
        else if (name === "w:tab") say("\t", look);
        else if (name === "w:br") say(attributes["w:type"] === "page" ? PAGE_BREAK : "\n", look);
        else if (name === "w:cr") say("\n", look);
        else if (name === "w:noBreakHyphen") say("-", look);
        else if (name === "w:sym") say("▪", look);
        else if (name === "w:footnoteReference" || name === "w:endnoteReference") {
          const note = name === "w:endnoteReference" ? `e${id}` : id;
          this.notes.add(note);
          say(`[^${note}]`, { note });
        } else if (name === "w:commentReference") this.comments.add(id);
        else if (name === "w:instrText" && field && !field.isShown) field.instruction += textOf(element);
        else if (name === "w:fldChar") {
          const type = attributes["w:fldCharType"];
          if (type === "begin") fields.push({ instruction: "", isShown: false });
          else if (type === "end") fields.pop();
          else if (field) {
            fields.pop();
            show(field);
            fields.push(field);
          }
        } else if (/^(?:w:drawing|w:pict|w:object|mc:AlternateContent)$/u.test(name))
          say(this.figure(element, part));
      }
    };
    const visit = (parent: XmlElement, link?: string): void => {
      for (const element of childElements(parent)) {
        const { name, attributes } = element;
        if (name === "w:r") readRun(element, link);
        else if (name === "w:hyperlink") {
          const target = this.document.file.relations(part).find((r) => r.id === attributes["r:id"])?.target;
          const anchor = attributes["w:anchor"];
          visit(element, target ? target + (anchor ? `#${anchor}` : "") : undefined);
        } else if (name === "w:fldSimple") {
          const field = { instruction: attributes["w:instr"] ?? "", isShown: true };
          show(field);
          fields.push(field);
          visit(element, link);
          fields.pop();
        } else if (name.startsWith("m:"))
          say([...descendants(element, "m:t")].map(textOf).join(""), { italic: true });
        else if (!/^w:(?:del|moveFrom|pPr|sdtPr)$/u.test(name)) visit(element, link);
      }
    };
    visit(paragraph);
    return runs;
  }

  private lookOf(properties: XmlElement | undefined, link: string | undefined): RunLook {
    if (properties === undefined) return link ? { link } : {};
    const raised = valueOf(properties, "w:vertAlign");
    const style = this.styleOf(properties, "w:rStyle");
    return {
      ...(isOn(properties, "w:b") ? { bold: true } : {}),
      ...(isOn(properties, "w:i") ? { italic: true } : {}),
      ...(isOn(properties, "w:strike") ? { strike: true } : {}),
      ...(isOn(properties, "w:u") && !link ? { underline: true } : {}),
      ...(/^(?!none)./u.test(valueOf(properties, "w:highlight") ?? "") ? { highlight: true } : {}),
      ...(raised === "superscript" ? { raised: "super" } : raised === "subscript" ? { raised: "sub" } : {}),
      ...(/\bcode$|^verbatim char$|^source text$/u.test(style) ? { code: true } : {}),
      ...(link ? { link } : {}),
    };
  }

  /** What stands in a line without being text, told in brackets; nothing for a shape without words. */
  private figure(element: XmlElement, part: string): string {
    if (element.name === "mc:AlternateContent") {
      const ways = childElements(element).map((way) => childElements(way).map((e) => this.figure(e, part)));
      return ways.map((said) => said.join("")).find(Boolean) ?? "";
    }
    const first = (name: string): XmlElement | undefined => [...descendants(element, name)][0];
    const { file } = this.document;
    const { name = "", descr = "" } = first("wp:docPr")?.attributes ?? {};
    const about = (kind: string, text: string): string =>
      `[${kind}${text.trim() ? `: ${plain(text).replace(/\s+/gu, " ")}` : ""}]`;
    const chart = file.related(part, first("c:chart")?.attributes["r:id"]);
    if (chart) return this.chart(file.xml(chart));
    // A chart made of shapes is one thing: its labels are not texts.
    if (/^Chart \d+$/u.test(name) && descr) return about("drawing", descr);
    const boxes = [...descendants(element, "w:txbxContent", (e) => e.name !== "w:txbxContent")];
    const said = boxes.map((box) => this.aside(box, part)).filter(Boolean);
    if (said.length > 0) return about("box", said.join(" / "));
    const mark = [...descendants(element, "v:textpath")].find((e) => e.attributes["string"])?.attributes[
      "string"
    ];
    if (mark) return about("watermark", mark);
    const words = file.related(part, first("dgm:relIds")?.attributes["r:dm"]);
    if (words) return about("diagram", [...descendants(file.xml(words), "a:t")].map(textOf).join(" / "));
    if (first("o:OLEObject")) return about("object", first("o:OLEObject")?.attributes["ProgID"] ?? "");
    const isPicture = first("pic:pic") ?? first("v:imagedata");
    return isPicture ? about("picture", descr || name) : "";
  }

  /** "[chart bar | July, August | 2025: 12, 14 | 2026: 13, 17]". */
  private chart(root: XmlElement): string {
    const { type, title, categories, series } = readChart(root);
    const isShort = series.length * categories.length <= VALUES_MOST;
    const values = isShort
      ? [categories.join(", "), ...series.map((s) => `${s.name}: ${s.values.join(", ")}`)]
      : [`${categories.length} points`, series.map((s) => s.name).join(", ")];
    return `[${[`chart ${type}${title ? ` ${title}` : ""}`, ...values.filter(Boolean)].join(" | ")}]`;
  }
}
