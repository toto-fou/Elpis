// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/page.ts — one slide being drawn: texts in the places of its layout at the largest size that holds, and every form of content in the box it is given. */
import { captionOf, unitLine } from "../../charts/chart";
import type { Chart } from "../../charts/chart";
import { marksIn } from "../../charts/drawing";
import { embedChart } from "../../sheets/content/embedded-chart";
import { fitted, outset } from "../../design/box";
import type { Box } from "../../design/box";
import type { Theme } from "../../design/theme";
import { placeable } from "../../input/context";
import type { Context } from "../../input/context";
import type { Notes } from "../../input/fields";
import { child, descendants, x } from "../../ooxml/xml";
import { inlineRuns, withoutMarks } from "../../text/inline";
import type { Run } from "../../text/inline";
import { labels } from "../../text/language";
import type { Language } from "../../text/language";
import { fitSize, LINE_HEIGHT, wrapText } from "../../text/measure";
import { Canvas } from "../drawing/canvas";
import type { Deck, SlideEntry } from "../deck";
import { INSETS, isTitle, roomOf } from "../design/layouts";
import type { Layout, Place } from "../design/layouts";
import { MASTER_COLORS, SLIDE_TYPE } from "../design/master";
import { drawTable, tableStyle } from "../drawing/table";
import { heightOf, indentAt } from "../drawing/text";
import type { Paragraph } from "../drawing/text";
import type { Content, Point } from "./forms";
import { listHeight, pointParagraphs, sizesIn, TEXT_SIZES } from "./lists";
import type { House } from "./house";
import { setText, shrink } from "./rewriting";
import { drawSteps } from "./steps";
import { drawTiles } from "./tiles";

/** What drawing slides needs. */
export interface Workshop {
  deck: Deck;
  theme: Theme;
  /** The deck is in our own design, not in that of a template. */
  isOurs: boolean;
  language: Language;
  notes: Notes;
  footer: string;
  numbered: boolean;
  context: Pick<Context, "picture" | "plot">;
  /** The look its slides share without their layouts. */
  house?: House | undefined;
}

/** Told of a slide, or of a shape, whose text is too long even at the smallest size. */
export const TOO_MUCH = "too much text, it goes over its place: shorten it or split it";
const TITLE_SIZES = [44, 40, 36, 32, 28, 26, 24, 22, 20, 18];
const isSame = (a: Box, b: Box): boolean =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height) < 1;

export class Page {
  readonly theme: Theme;
  readonly canvas: Canvas;
  private readonly part: string;
  private readonly shop: Workshop;
  private readonly layout: Layout;
  /** Title of the slide: a chart does not say it again. */
  readonly title: string;
  /** A text is too long for its room even at the smallest size. */
  isOver = false;
  /** What is drawn after everything else. */
  private last: (() => void) | null = null;

  /** `part` is that of a slide that exists already: the caller places what is drawn, after the shape of number `last`. */
  constructor(shop: Workshop, layout: Layout, title: string, part?: string, last?: number) {
    this.shop = shop;
    this.layout = layout;
    this.title = withoutMarks(title);
    this.theme = shop.theme;
    this.part = part ?? shop.deck.reserve(layout);
    const { file } = shop.deck;
    const link = (address: string): string => file.relate(this.part, "hyperlink", address, true);
    this.canvas = new Canvas({ theme: shop.theme, language: shop.language, link }, last);
  }

  /** Takes the look the slides of the deck share, with a title of its own. */
  wear({ title, around }: House, words: string): void {
    const { file } = this.shop.deck;
    const [heading] = [title, ...around].map(({ element, part }) => {
      const copy = this.canvas.adopt(element);
      const links = file.relations(part);
      for (const { attributes } of [copy, ...descendants(copy)])
        for (const [name, id] of Object.entries(attributes)) {
          const link = name.startsWith("r:") ? links.find((one) => one.id === id) : undefined;
          if (link) attributes[name] = file.relate(this.part, link.type, link.target, link.external);
        }
      return copy;
    });
    const body = child(heading, "p:txBody");
    if (!body) return;
    setText(body, [{ runs: inlineRuns(words), level: 0 }], this.canvas.writer);
    this.isOver ||= !shrink(body, title.box, this.theme, { isTitle: true });
  }

  /** Notes a text that takes over a line more than its room. */
  hold(height: number, room: number, size: number): void {
    this.isOver ||= height > room + size * LINE_HEIGHT + 0.5;
  }

  /** Texts in a place of the layout, smaller when they do not hold at its size; returns their height. */
  fill(
    place: Place | undefined,
    texts: readonly (readonly Run[])[],
    sizes: readonly number[] = TITLE_SIZES,
    box?: Box,
    anchor?: "t",
  ): number {
    if (place === undefined || texts.length === 0) return 0;
    const room = box ?? roomOf(place);
    const look = { bold: isTitle(place.type), heading: isTitle(place.type) };
    const shown = texts.map((runs) => ({
      ...look,
      runs: place.caps ? runs.map((run) => ({ ...run, text: run.text.toUpperCase() })) : runs,
    }));
    const at = (size: number): number => heightOf(shown, room.width, this.theme, size);
    const size = fitSize(sizesIn(place, sizes), room.height + 1, at);
    this.hold(at(size), room.height, size);
    this.write(
      texts.map((runs) => ({ runs, size })),
      room,
      place,
      anchor,
    );
    return at(size);
  }

  /** Paragraphs in a place of the layout, moved when the box is not its own; in a text box without a place. */
  write(paragraphs: readonly Paragraph[], box: Box, place: Place | undefined, anchor?: "t" | "ctr"): void {
    const look = anchor ? { anchor } : {};
    if (place === undefined) {
      const { ink } = this.theme;
      const alone = paragraphs.map((p) => ({
        color: ink,
        bullet: "dot" as const,
        indent: indentAt(p.level),
        ...p,
      }));
      this.canvas.text(box, alone, look);
      return;
    }
    const outer = outset(box, place.insets);
    // What the place already says is left to it: the text follows a change of the master.
    const isHead = place.type === "title";
    const alone = { color: this.theme.ink, bullet: "none", bold: isHead, heading: isHead } as const;
    const own = paragraphs.map(({ size, ...p }) => ({
      ...(place.isMissing ? alone : {}),
      ...p,
      ...(size === undefined || size === place.levels[p.level ?? 0]?.size ? {} : { size }),
    }));
    this.canvas.placeholder(own, {
      ...look,
      ...(place.insets.every((inset, i) => inset === INSETS[i]) ? {} : { insets: place.insets }),
      ...(place.type ? { type: place.type } : {}),
      ...(place.idx === undefined ? {} : { idx: place.idx }),
      ...(!place.isMissing && isSame(outer, place.box) ? {} : { box: outer }),
    });
  }

  private points(
    points: readonly Point[],
    box: Box,
    place: Place | undefined,
    numbered: number | undefined,
    anchor?: "ctr",
  ): void {
    const at = (size: number, spread = 0): Paragraph[] =>
      pointParagraphs(points, size, { place, numbered, spread });
    const height = (size: number): number => listHeight(at(size), box.width, this.theme, place);
    const { house } = this.shop;
    // Beside slides in small text, a little larger is enough.
    const most = house?.size && !place ? Math.max(14, house.size * 1.25) : Infinity;
    const sizes = sizesIn(
      place,
      TEXT_SIZES.filter((s) => s <= most),
    );
    const size = fitSize(sizes, box.height, height);
    this.hold(height(size), box.height, size);
    const gaps = Math.max(1, points.filter((p) => p.level === 0).length - 1);
    const spare = Math.max(0, (box.height - height(size)) / gaps) * 0.8;
    this.write(at(size, Math.min(size * (numbered ? 1.2 : 0.5), spare)), box, place, anchor);
  }

  private prose(
    paragraphs: readonly (readonly Run[])[],
    box: Box,
    place: Place | undefined,
    anchor?: "ctr",
  ): void {
    const at = (size: number): Paragraph[] =>
      paragraphs.map((runs) => ({
        runs,
        size,
        bullet: "none",
        indent: 0,
        before: Math.round(size * 0.6),
      }));
    // Lines longer than about ninety characters tire the eye.
    const wide = (size: number): number => Math.min(box.width, size * 42);
    const sizes = sizesIn(place, TEXT_SIZES.slice(1)).filter((s) => s < 24);
    const height = (s: number): number => heightOf(at(s), wide(s), this.theme);
    const size = fitSize(sizes, box.height, height);
    this.hold(height(size), box.height, size);
    this.write(at(size), { ...box, width: wide(size) }, place, anchor);
  }

  /** A line above an object that says what it shows; returns the room left. */
  caption(text: string, box: Box): Box {
    if (!text) return box;
    this.canvas.text({ ...box, height: 18 }, [
      { runs: inlineRuns(text), size: 14, color: this.theme.inkSoft, bullet: "none" },
    ]);
    return { ...box, y: box.y + 26, height: box.height - 26 };
  }

  /** The line above a figure: its title and its unit, or its unit alone when its title is that of the slide. */
  private legend({ title, unit }: { title: string; unit: string }, box: Box): Box {
    const isSaid = !title || title.toLowerCase() === this.title.toLowerCase();
    return this.caption(isSaid ? unitLine(unit, this.shop.language) : captionOf({ title, unit }), box);
  }

  private async chart(chart: Chart, box: Box, idx: string | undefined): Promise<void> {
    const { deck, language, theme } = this.shop;
    const frame = this.legend(chart, box);
    const look = { theme, language, size: 14, width: frame.width, height: frame.height };
    const part = await embedChart(deck.file, "ppt/", chart, look);
    const id = deck.file.relate(this.part, "chart", part);
    this.canvas.chart(frame, id, { name: "Chart", alt: captionOf(chart) }, idx);
  }

  private table(
    { grid, caption }: Extract<Content, { form: "table" }>,
    box: Box,
    idx: string | undefined,
  ): void {
    const { deck, theme } = this.shop;
    tableStyle(deck.file, deck.main, theme);
    const frame = this.legend({ title: caption, unit: "" }, box);
    const { table, height } = drawTable(grid, frame, this.canvas.writer);
    this.hold(height, frame.height, 0);
    const alt = withoutMarks(caption || this.title);
    this.canvas.table({ ...frame, height }, table, { name: "Table", alt }, idx);
  }

  /** A chart Office has no form for: the marks of its drawing, in the colours of the deck. */
  private drawing({ title, unit, option }: Extract<Content, { form: "drawing" }>, box: Box): void {
    const { theme, context, language, notes } = this.shop;
    const frame = this.legend({ title, unit }, box);
    const drawer = { name: `'${title}'`, theme, plot: context.plot, language, notes, scale: 1.15 };
    const marks = marksIn(frame, option, drawer);
    if (marks.length === 0) this.missing(title, frame);
    else this.canvas.drawing(frame, marks, { name: "Chart", alt: captionOf({ title, unit }) });
  }

  /** The place of what cannot be shown. */
  private missing(what: string, frame: Box): void {
    const { theme } = this;
    this.canvas.shape(frame, {
      name: "Missing",
      fill: theme.surface,
      line: [theme.rule, 1],
      anchor: "ctr",
      text: [{ runs: [{ text: what }], size: 14, color: theme.muted, align: "ctr" }],
    });
  }

  private async picture(path: string, caption: string, box: Box): Promise<void> {
    const { deck, theme, notes, context } = this.shop;
    const room = { ...box, height: box.height - (caption ? 24 : 0) };
    const picture = await placeable(path, context.picture, notes);
    const frame = picture ? fitted(room, picture.width / picture.height) : room;
    if (picture) {
      const part = deck.file.media("ppt/media/", picture.bytes, picture.extension);
      const alt = withoutMarks(caption || this.title);
      this.canvas.picture(frame, deck.file.relate(this.part, "image", part), { name: "Picture", alt });
    } else this.missing(labels(this.shop.language).missing, frame);
    if (caption)
      this.canvas.text({ ...box, y: frame.y + frame.height + 6, height: 18 }, [
        { runs: inlineRuns(caption), size: 13, color: theme.muted, align: "ctr" },
      ]);
  }

  /** The line to remember, in a band at the foot of a box, drawn last as it is read last; returns the room left above. */
  takeaway(text: string, box: Box): Box {
    if (!text) return box;
    const { theme } = this;
    const lines = (size: number): number =>
      wrapText(withoutMarks(text), box.width - 38, { size, bold: true, font: theme.bodyFont }).length;
    const size = fitSize([18, 16, 15, 14], 48, (s) => lines(s) * s * LINE_HEIGHT);
    const height = Math.max(44, lines(size) * size * LINE_HEIGHT + 20);
    this.hold(height, box.height / 2, size);
    const band = { ...box, y: box.y + box.height - height, height };
    const color = theme.dark ? theme.ink : theme.accentDeep;
    this.last = () =>
      this.canvas.marked(band, "Key Message", {
        name: "Message",
        fill: theme.accentSoft,
        anchor: "ctr",
        insets: [20, 4, 18, 4],
        text: [{ runs: inlineRuns(text), size, bold: true, color }],
      });
    return { ...box, height: box.height - height - 18 };
  }

  /** Draws a content in a box, in the place of the layout when one is given. */
  async draw(content: Content, box: Box, place?: Place, anchor?: "ctr"): Promise<void> {
    // A place for any content takes a chart or a table as PowerPoint would put it.
    const idx = place?.type === "" || place?.type === "obj" ? place.idx : undefined;
    switch (content.form) {
      case "points":
        return this.points(content.points, box, place, content.numbered, anchor);
      case "prose":
        return this.prose(content.paragraphs, box, place, anchor);
      case "tiles":
        return drawTiles(this, content.tiles, box);
      case "table":
        return this.table(content, box, idx);
      case "chart":
        return this.chart(content.chart, box, idx);
      case "timeline":
      case "process":
        return drawSteps(this, content.steps, content.form, box);
      case "picture":
        return this.picture(content.path, content.caption, box);
      case "drawing":
        return this.drawing(content, box);
    }
  }

  /** Writes the slide in its part, with its footer and its number, and lists it in the deck; `where` is its name in the messages. */
  finish(where: string, before?: SlideEntry): SlideEntry {
    const { deck, footer, numbered, notes } = this.shop;
    if (this.isOver) notes.warn(`${where}: ${TOO_MUCH}`);
    this.last?.();
    for (const { type, idx = "" } of this.layout.places)
      if (type === "ftr" && footer) this.canvas.placeholder([{ runs: [{ text: footer }] }], { type, idx });
      else if (type === "sldNum" && numbered) this.canvas.slideNumber(idx);
    deck.file.set(
      this.part,
      x("p:sld", null, x("p:cSld", null, this.canvas.tree()), MASTER_COLORS),
      SLIDE_TYPE,
    );
    return deck.add(this.part, before);
  }
}
