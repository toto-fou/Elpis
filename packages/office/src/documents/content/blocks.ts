// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/blocks.ts — the blocks of a Markdown text written in the styles of a document: headings, texts, lists, callouts, tables, figures, pages of another shape. */
import type { Token, Tokens } from "marked";

import { captionOf, readFigure } from "../../charts/chart";
import { readChartData } from "../../charts/data";
import { chartOption, placeable } from "../../input/context";
import type { Context } from "../../input/context";
import type { Notes } from "../../input/fields";
import { child, childElements, ensure, put, removeChildren, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { gridOf, readGrid } from "../../text/grid";
import type { Grid } from "../../text/grid";
import { inlineRuns, readRuns, withoutMarks, withoutTags, wordsOf } from "../../text/inline";
import type { Run } from "../../text/inline";
import { labels } from "../../text/language";
import type { Language } from "../../text/language";
import { isList, lengthOf } from "../../text/markdown";
import type { Block, FigureToken, ZoneToken } from "../../text/markdown";
import { pageOf, textWidth } from "../document";
import type { WordFile } from "../document";
import { emptyLine, lineBetween, PARAGRAPH_ORDER, propertiesOf, sectionIn, twips } from "../design/look";
import type { ParagraphLook, TextLook } from "../design/look";
import { calloutColor, CALLOUT_SIDES, LIST_STEP, listStyle } from "../design/styles";
import { boxElement } from "./checkbox";
import { contentsElement } from "./contents";
import { sequenceOf } from "./fields";
import { chartRun, drawnRun, pictureRun } from "./figure";
import { calloutKind, linkedWords, namesIn, readHeading, readItems, readLinks, readQuote } from "./items";
import type { Caption, Item, Links, Quote } from "./items";
import { pointsOf } from "./lists";
import { readPictures } from "./pictures";
import type { Pictures } from "./pictures";
import type { Points } from "./lists";
import { putInSection, zoneSection } from "./sections";
import { calloutElement, tableElement, tilesElement } from "./table";
import type { Align } from "./table";
import { bookmarkOf, field, TextWriter } from "./text";

/** What writing in a document needs. */
interface Shop {
  document: WordFile;
  language: Language;
  notes: Notes;
  context: Pick<Context, "chart" | "picture" | "plot">;
}

/** Where blocks are written. */
export interface Place {
  /** The section around them. */
  section: XmlElement;
  /** Something stands before them. */
  isAfter: boolean;
  /** They start a page. */
  isNewPage?: boolean;
  /** Something comes after it: a page break it ends with counts. */
  isFollowed?: boolean;
  /** Levels taken from the headings, so that the first one is of level 1. */
  shift?: number;
  /** Levels of headings a table of contents lists. */
  depth?: number;
  /** The list they are beside: points of its kind go on with it. */
  list?: Points | undefined;
  /** The marks of the notes called where they are written. */
  called?: ReadonlyMap<string, XmlElement> | undefined;
}

/** What a line under a table or a figure starts with, to say where it comes from. */
const SOURCE = /^(?:sources?|notes?|lecture|quelle|fuentes?|fonte)\s*:/iu;

/** What blocks stand in: the page, the point of a list, a box. */
interface Frame {
  /** Style of the running text; none is that of the document. */
  body: string | undefined;
  /** Space at the left of what stands in a point of a list, then all the width that is taken around. */
  inset: number;
  taken: number;
}

class BlockWriter {
  readonly written: XmlElement[] = [];
  private readonly shop: Shop;
  private readonly place: Place;
  private readonly writer: TextWriter;
  private readonly links: Links;
  private readonly pictures: Pictures = new Map();
  /** The names that are taken. */
  private readonly known: Set<string>;
  private section: XmlElement;
  private frame: Frame;
  /** The next block starts a page. */
  private isStarting: boolean;
  private isAfterTable = false;

  constructor(shop: Shop, place: Place, blocks: readonly Block[]) {
    const { document, language, notes } = shop;
    this.shop = shop;
    this.place = place;
    this.section = place.section;
    this.isStarting = place.isNewPage ?? false;
    this.frame = { body: document.habits.body, inset: 0, taken: 0 };
    // Only a text that gives a name, or leads to one, has to know them.
    const isLinked = blocks.some(({ raw }) => /[#@]/u.test(raw));
    this.known = new Set(isLinked ? namesIn(document) : []);
    this.links = readLinks(blocks, this.known);
    this.writer = new TextWriter({
      ...linkedWords(document, language, notes, this.links),
      ...(place.called ? { called: place.called } : {}),
      pictures: this.pictures,
    });
  }

  /** Writes all the blocks of a text, and says which of its notes were not called. */
  async all(blocks: readonly Block[]): Promise<XmlElement[]> {
    const { notes, called } = this.links;
    await this.blocks(blocks, this.place.list);
    // A page break asked alone.
    if (this.isStarting && (this.written.length === 0 ? !this.place.isNewPage : this.place.isFollowed))
      this.written.push(emptyLine(1, true));
    for (const id of notes.keys())
      if (!called.has(id)) this.warn(`note [^${id}] is not called in the text: it is left out`);
    return this.written;
  }

  private warn(message: string): void {
    this.shop.notes.warn(message);
  }
  private style(role: string): string {
    return this.shop.document.styles.id(role);
  }

  /** Width of a line of text, in points. */
  private get width(): number {
    const { attributes = {} } = child(this.section, "w:cols") ?? {};
    const count = Number(attributes["w:num"] ?? 1);
    const between = ((count - 1) * Number(attributes["w:space"] ?? 0)) / 20;
    return (textWidth(pageOf(this.section)) - between) / count - this.frame.taken;
  }

  /** The space above a text whose style leaves none: a table leaves none either. */
  private get room(): ParagraphLook {
    return this.isAfterTable ? { before: 10 } : {};
  }

  /** The place of a block whose style starts at `own` points, inside the point of a list. */
  private within(own = 0): ParagraphLook {
    const { inset } = this.frame;
    return inset > 0 ? { left: inset + own } : {};
  }

  private add(content: readonly XmlElement[], look: ParagraphLook): XmlElement {
    const all = this.isStarting ? { ...look, newPage: true } : look;
    const paragraph = this.writer.holder(all, content);
    this.written.push(paragraph);
    this.isStarting = false;
    this.isAfterTable = false;
    return paragraph;
  }

  private say(runs: readonly Run[], look: ParagraphLook, base: TextLook = {}): XmlElement {
    return this.add(this.writer.runs(runs, base, look), look);
  }

  /** A table cannot start a page by itself, nor touch another. */
  private addTable(table: XmlElement): void {
    if (this.isStarting) this.written.push(emptyLine(1, true));
    else if (this.isAfterTable) this.written.push(lineBetween());
    this.written.push(table);
    this.isStarting = false;
    this.isAfterTable = true;
  }

  /** Writes blocks; `near` is the list what is first or last among them can go on with. */
  async blocks(blocks: readonly Block[], near?: Points): Promise<void> {
    const items = readItems(blocks);
    for (const [i, item] of items.entries()) {
      const [before, after] = [items[i - 1]?.block, items[i + 1]?.block];
      if (near && isList(item.block) && !(before && after)) await this.list(item.block, 0, near);
      else await this.block(item, before, after);
    }
  }

  private async block({ block, caption }: Item, before?: Block, after?: Block): Promise<void> {
    switch (block.type) {
      case "heading":
        this.heading(block as Tokens.Heading, after);
        break;
      case "list":
        await this.list(block as Tokens.List, 0);
        break;
      case "table":
        await this.markdownTable(block as Tokens.Table, caption);
        break;
      case "figure":
        await this.figure(block as FigureToken, caption);
        break;
      case "blockquote":
        await this.quote(readQuote(block as Tokens.Blockquote));
        break;
      case "code":
        this.code(block as Tokens.Code);
        break;
      case "contents":
        this.contents(before);
        break;
      case "newpage":
        this.isStarting = this.written.length > 0 || this.place.isAfter;
        break;
      case "zone":
        await this.zone(block as ZoneToken);
        break;
      case "hr":
        this.rule(before, after);
        break;
      case "html":
        this.html(block.raw);
        break;
      default:
        await this.paragraph(block as Tokens.Paragraph, before, after);
    }
  }

  private bookmark(name: string, content: XmlElement[]): XmlElement[] {
    const id = this.shop.document.next("w:bookmarkStart");
    return [
      x("w:bookmarkStart", { "w:id": id, "w:name": name }),
      ...content,
      x("w:bookmarkEnd", { "w:id": id }),
    ];
  }

  /** Gives words the name a label asks, unless something has it. */
  private named(label: string, content: XmlElement[]): XmlElement[] {
    const name = bookmarkOf(label);
    if (!label) return content;
    if (this.known.has(name)) {
      this.warn(`{#${label}} is already the name of something else: give another one`);
      return content;
    }
    this.known.add(name);
    return this.bookmark(name, content);
  }

  private heading(heading: Tokens.Heading, after?: Block): void {
    const { text, label, isContents } = readHeading(heading);
    if (isContents && after?.type === "contents") return;
    const level = Math.min(6, Math.max(1, heading.depth - (this.place.shift ?? 0)));
    const names = [bookmarkOf(withoutMarks(text))].filter((name) => this.links.headings.delete(name));
    const { habits } = this.shop.document;
    const { title } = habits;
    const { look, italic } = title
      ? { look: { like: x("w:pPr", null, title.paragraph) } }
      : habits.heading(level);
    const writer = title ? new TextWriter({ ...this.writer.words, worn: title.words }) : this.writer;
    const words = names.reduce(
      (content, name) => this.bookmark(name, content),
      writer.runs(inlineRuns(text), italic ? { italic } : {}, look),
    );
    this.add(this.named(label, words), look);
  }

  private contents(before?: Block): void {
    const { document, language } = this.shop;
    const said = before?.type === "heading" ? readHeading(before as Tokens.Heading) : null;
    const title = said?.isContents ? said.text : labels(language).contents;
    this.written.push(contentsElement(document, title, this.place.depth ?? 3, this.isStarting));
    this.isStarting = false;
    this.isAfterTable = false;
  }

  /** A line across the page; beside a heading or at an end, it says nothing more. */
  private rule(before?: Block, after?: Block): void {
    const isIdle = (block?: Block): boolean =>
      block === undefined || /^(?:heading|newpage|zone|contents)$/u.test(block.type);
    if (isIdle(before) || isIdle(after)) return;
    const line = { color: this.shop.document.theme.rule, width: 0.75 };
    this.add([], { borders: { bottom: line }, after: 12, line: 0.5 });
  }

  private html(raw: string): void {
    if (/<(?:img|table|svg|iframe)\b/iu.test(raw))
      this.warn("HTML is not read in a document: write pictures, tables and layout in Markdown");
    const text = withoutTags(raw).replaceAll(/\s+/gu, " ");
    if (text.trim()) this.say(inlineRuns(text.trim()), { style: this.frame.body, ...this.room });
  }

  private async paragraph(paragraph: Tokens.Paragraph, before?: Block, after?: Block): Promise<void> {
    const tokens = (paragraph.tokens as Token[] | undefined) ?? [];
    const pictures = tokens.filter((token): token is Tokens.Image => token.type === "image");
    if (pictures.length > 0 && tokens.every((t) => t.type === "image" || t.type === "br" || !t.raw.trim())) {
      const token = { type: "figure", raw: "", chart: "", label: "", width: "" } as const;
      for (const { href, text } of pictures) await this.figure({ ...token, path: href, caption: text });
      return;
    }
    if (pictures.length > 0)
      this.warn("a picture inside a sentence is written as its text: put it alone on its line");
    const runs = readRuns(tokens.length > 0 ? tokens : [paragraph], {});
    const text = wordsOf(runs);
    if ((before?.type === "table" || before?.type === "figure") && SOURCE.test(text) && text.length < 300) {
      this.say(runs, { style: this.style("Source") });
      return;
    }
    // What announces a list, a table or a text stays with it.
    const isTitle = text.length < 120 && runs.every((run) => run.bold ?? !run.text.trim());
    const isFigure = after?.type === "table" || after?.type === "figure";
    const isKept = after !== undefined && (isTitle || isFigure || /[:：]\s*$/u.test(text));
    const isTabbed = this.frame.taken === 0 && this.shop.document.habits.isTabbed;
    this.say(isTabbed ? [{ text: "\t" }, ...runs] : runs, {
      style: this.frame.body,
      ...this.room,
      keepNext: isKept || undefined,
    });
  }

  private async list(list: Tokens.List, depth: number, parent?: Points): Promise<void> {
    const { document } = this.shop;
    const { styles, isOurs } = document;
    const points = pointsOf(document, list, depth, parent);
    const more = { style: styles.id(listStyle("Continue", depth)) };
    const airy: ParagraphLook = list.loose && isOurs ? { after: 6 } : {};
    const inset = LIST_STEP * (depth + 1);
    for (const item of list.items) {
      let isFirst = true;
      const blocks = (item.tokens as Block[]).filter(({ type }) => type !== "space" && type !== "checkbox");
      for (const block of blocks) {
        if (isList(block)) await this.list(block, depth + 1, points);
        else if (block.type === "text" || block.type === "paragraph") {
          const { tokens, text } = block as Tokens.Text;
          const runs = tokens ? readRuns(tokens, {}) : inlineRuns(text);
          const look = { ...(isFirst ? points.look : more), ...airy, ...this.room };
          if (item.task && isFirst) this.task(runs, item.checked ?? false, look, inset);
          else this.say(runs, look);
        } else {
          const { frame } = this;
          this.frame = { ...frame, inset, taken: frame.taken + inset - frame.inset };
          await this.block({ block });
          this.frame = frame;
        }
        isFirst = false;
      }
      if (blocks.length === 0) this.add([], points.look);
    }
    // The space under a list is that of a text.
    if (isOurs && depth === 0 && points !== parent) this.spread(7);
  }

  /** Changes the space under the last paragraph. */
  private spread(after: number): void {
    const last = this.written.at(-1);
    if (last?.name !== "w:p") return;
    ensure(propertiesOf(last), "w:spacing", PARAGRAPH_ORDER).attributes["w:after"] = String(twips(after));
  }

  /** A point with a box, which Word ticks at a click. */
  private task(runs: readonly Run[], isDone: boolean, look: ParagraphLook, left: number): void {
    this.add([boxElement(this.writer, isDone), x("w:r", null, x("w:tab")), ...this.writer.runs(runs)], {
      ...look,
      numbering: { id: 0, level: 0 },
      left,
      hanging: LIST_STEP,
    });
  }

  private async quote({ callout, author, blocks }: Quote): Promise<void> {
    if (callout) {
      await this.callout(callout, blocks);
      return;
    }
    const look = { style: this.style("Quote"), ...this.within(14) };
    for (const [i, block] of blocks.entries())
      if (block.type === "paragraph")
        this.say(readRuns((block as Tokens.Paragraph).tokens, {}), {
          ...look,
          ...(author || i < blocks.length - 1 ? { keepNext: true } : {}),
        });
      else await this.block({ block });
    const quiet = { italic: false, color: this.shop.document.theme.muted };
    if (author) this.say([{ text: "— " }, ...inlineRuns(author)], look, quiet);
  }

  /** A box holds blocks of any kind, written as they are elsewhere. */
  private async callout(
    { kind, title }: NonNullable<Quote["callout"]>,
    blocks: readonly Block[],
  ): Promise<void> {
    const { document, language } = this.shop;
    const { frame, isStarting, isAfterTable } = this;
    const before = this.written.splice(0);
    const style = this.style("CalloutText");
    this.frame = { body: style, inset: 0, taken: frame.taken + CALLOUT_SIDES };
    this.isStarting = false;
    this.say(
      inlineRuns(title || labels(language)[kind]),
      { style, keepNext: blocks.length > 0 || undefined },
      { bold: true, color: calloutColor(kind, document.theme) },
    );
    await this.blocks(blocks);
    // A cell ends with a paragraph.
    if (this.isAfterTable) this.written.push(emptyLine(1));
    else this.spread(3);
    const content = this.written.splice(0, Infinity, ...before);
    this.frame = frame;
    this.isStarting = isStarting;
    this.isAfterTable = isAfterTable;
    this.addTable(calloutElement(document, kind, content, this.width, frame.inset));
  }

  private code({ text, lang = "" }: Tokens.Code): void {
    if (/^(?:mermaid|plantuml|dot|graphviz)\b/iu.test(lang))
      this.warn(`a ${lang} diagram is written as its code: draw it with a chart_<type> tool`);
    const lines = text.replaceAll("\t", "    ");
    const isShort = lines.split("\n").length <= 30;
    const style = this.style("Code");
    this.say([{ text: lines, literal: true }], {
      style,
      ...this.within(7),
      keepLines: isShort || undefined,
    });
  }

  /** A table or a figure under its caption; above it in a file that writes its own so. */
  private captioned(kind: "table" | "figure", caption: Caption, write: (look: ParagraphLook) => void): void {
    const isNamed = Boolean(caption.text || caption.label);
    const isBelow = isNamed && this.shop.document.habits.captionsBelow.has(kind);
    if (!isBelow) this.caption(kind, caption, { keepNext: true });
    write(isBelow ? { keepNext: true } : {});
    if (isBelow) this.caption(kind, caption, { keepNext: false });
  }

  /** "Figure 2 – Sales by region", numbered by Word. */
  private caption(kind: "table" | "figure", { text, label, number }: Caption, look: ParagraphLook): void {
    if (!text && !label) return;
    const { document, language } = this.shop;
    const name = sequenceOf(document, kind) ?? labels(language)[kind];
    const start = number === undefined ? "" : ` \\r ${number}`;
    const lead = [
      ...this.writer.runs([{ text: `${name}\u00a0` }]),
      field(`SEQ ${name} \\* ARABIC${start}`, String(number ?? 0)),
    ];
    const words = text ? this.writer.runs([{ text: " – " }, ...inlineRuns(text)]) : [];
    this.add([...this.named(label, lead), ...words], {
      style: this.style("Caption"),
      ...this.within(),
      ...look,
    });
  }

  private table(grid: Grid, caption: Caption, align: readonly Align[] = []): void {
    const { document, notes } = this.shop;
    const { width } = this;
    const left = this.frame.inset;
    const style = document.habits.table;
    const { widths: shares, rowHeight } = caption.tags ?? {};
    const count = Math.max(grid.headers.length, grid.rows[0]?.length ?? 0);
    if (shares && shares.length !== count)
      notes.warn(`widths gives ${shares.length} columns, the table has ${count}: they are not used`);
    const { table, isTight } = tableElement(grid, this.writer, {
      width,
      left,
      align,
      style,
      shares,
      rowHeight,
    });
    if (isTight)
      notes.warn(
        `the table '${withoutMarks(grid.headers[0] ?? "")}…' has too many columns for the page: put it between "::: landscape" and ":::", or cut it in two`,
      );
    this.captioned("table", caption, () => this.addTable(table));
  }

  private async markdownTable(
    { header, rows, align }: Tokens.Table,
    caption: Caption = { text: "", label: "" },
  ): Promise<void> {
    const { notes, context } = this.shop;
    await readPictures(
      rows.flat().map((cell) => cell.text),
      context,
      notes,
      this.pictures,
    );
    const texts = (cells: readonly Tokens.TableCell[]): string[] => cells.map((cell) => cell.text);
    const grid = rows.length > 0 ? gridOf(texts(header), rows.map(texts)) : gridOf([], [texts(header)]);
    this.table(grid, caption, align);
  }

  /** What a chart is called in what is told of it: its title, or its first line. */
  private nameOf({ title, text }: { title: string; text: string }): string {
    return `chart '${title || (text.trim().split("\n")[0] ?? "").slice(0, 40)}'`;
  }

  /** The width a figure asks: a share of the text, or a length. */
  private widthOf({ width }: FigureToken): number | undefined {
    const points = lengthOf(width, this.width);
    return points === undefined ? undefined : Math.min(this.width, Math.max(40, points));
  }

  private async figure(token: FigureToken, typed?: Caption): Promise<void> {
    if (!token.chart && !token.data) {
      await this.picture(token, typed ?? { text: token.caption, label: token.label });
      return;
    }
    const { document, language, notes, context } = this.shop;
    const { width } = this;
    const figure = token.data
      ? readChartData(token.data.text, language, notes, this.nameOf(token.data), token.data)
      : readFigure(chartOption(token.chart, context.chart), language, notes);
    if (figure.form === "table") {
      const grid = readGrid(
        { header: figure.columns, rows: figure.rows },
        language,
        `chart !${token.chart}`,
        notes,
      );
      this.table(grid, typed ?? { text: token.caption || figure.title, label: token.label });
      return;
    }
    const caption = typed ?? { text: token.caption || captionOf(figure), label: token.label };
    if (figure.form === "tiles") {
      // Only one that is referred to needs a number.
      if (caption.label) this.caption("figure", caption, { keepNext: true });
      else if (caption.text)
        this.say(inlineRuns(caption.text), { style: this.style("Caption"), keepNext: true });
      this.addTable(tilesElement(figure.tiles, this.writer, width, this.frame.inset));
      return;
    }
    const alt = withoutMarks(caption.text);
    const name = `!${token.chart}`;
    const box = { width: this.widthOf(token) ?? width, language, name, plot: context.plot, notes };
    const drawing =
      figure.form === "chart"
        ? await chartRun(document, figure.chart, alt, box)
        : drawnRun(document, figure.option, alt, box);
    this.show(drawing, name, caption);
  }

  /** A figure in a line of its own, or its place when there is nothing to show. */
  private show(run: XmlElement | null, name: string, caption: Caption): void {
    const style = this.style("Figure");
    this.captioned("figure", caption, (look) => {
      if (run) this.add([run], { style, ...this.room, ...this.within(), ...look });
      else this.missing(name);
    });
  }

  private async picture(token: FigureToken, caption: Caption): Promise<void> {
    const { document, notes, context, language } = this.shop;
    const picture = await placeable(token.path, context.picture, notes);
    const box = {
      width: this.widthOf(token) ?? Math.min(this.width, (picture?.width ?? 0) * 0.75),
      height: pageOf(this.section).height * 0.55,
    };
    const [, file = ""] = /([^/]*?)(?:\.\w+)?$/u.exec(token.path) ?? [];
    const alt = withoutMarks(caption.text || file);
    this.show(picture && pictureRun(document, picture, alt, box), labels(language).missing, caption);
  }

  /** The place of what could not be found. */
  private missing(what: string): void {
    const { theme, styles } = this.shop.document;
    const edge = { color: theme.rule, width: 0.75, space: 4 };
    // Its height is made of lines: the space of a border may cover what comes under it.
    this.say(
      [{ text: `\n${what}\n` }],
      {
        style: styles.id("Figure"),
        borders: { top: edge, left: edge, bottom: edge, right: edge },
        fill: theme.surface,
        before: 8,
        after: 10,
        left: this.frame.inset + 5,
        right: 5,
        align: "center",
      },
      { color: theme.muted },
    );
  }

  /** Ends the section of what is written: its properties are in its last paragraph. */
  private close(section: XmlElement): void {
    const last = this.written.at(-1);
    const isFree = last?.name === "w:p" && !sectionIn(last);
    const holder = isFree ? last : emptyLine(1);
    if (!isFree) this.written.push(holder);
    put(propertiesOf(holder), section, PARAGRAPH_ORDER);
  }

  /** Blocks on a page turned, or in columns, between those before and those after. */
  private async zone({ about, tokens }: ZoneToken): Promise<void> {
    const blocks = tokens as Block[];
    const { section: outer } = this;
    const zone = zoneSection(outer, about);
    if (zone === null) {
      const [, name = "", title = ""] = /^\s*(\S+)\s*(.*)$/u.exec(about) ?? [];
      const kind = calloutKind(name);
      if (!kind) this.warn(`'::: ${about}' is not known: write "::: landscape" or "::: columns 2"`);
      await (kind ? this.callout({ kind, title }, blocks) : this.blocks(blocks));
      return;
    }
    const last = this.written.at(-1);
    const before = sectionIn(last);
    if (!before && (last || this.place.isAfter)) this.close(structuredClone(outer));
    const isTurned = before && pageOf(before).width !== pageOf(zone).width;
    if (isTurned) removeChildren(zone, (e) => e.name === "w:type");
    const references = childElements(outer).filter((e) => /Reference$/u.test(e.name));
    zone.children.unshift(...structuredClone(references));
    const isInColumns = child(zone, "w:cols")?.attributes["w:num"] !== undefined;
    this.section = zone;
    this.isStarting = false;
    await this.blocks(blocks);
    this.close(zone);
    this.section = outer;
    this.isAfterTable = false;
    // What follows is a section of its own: it is not the first of the document.
    removeChildren(outer, (e) => /^w:(?:type|titlePg|pgNumType)$/u.test(e.name));
    if (isInColumns) putInSection(outer, x("w:type", { "w:val": "continuous" }));
  }
}

/** Writes blocks as the elements of a document, in its styles. */
export function writeBlocks(blocks: readonly Block[], shop: Shop, place: Place): Promise<XmlElement[]> {
  return new BlockWriter(shop, place, blocks).all(blocks);
}
