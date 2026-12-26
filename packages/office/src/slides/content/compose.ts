// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/compose.ts — composes the slides asked on a deck: the layout that suits each, the room each content gets, a new slide when a list or a table is too long for one. */
import type { Theme } from "../../design/theme";
import { fold } from "../../input/fields";
import { inlineRuns } from "../../text/inline";
import type { Run } from "../../text/inline";
import { labels } from "../../text/language";
import type { Language } from "../../text/language";
import { fitSize } from "../../text/measure";
import { columnsOf } from "../../design/box";
import type { Box } from "../../design/box";
import type { SlideEntry } from "../deck";
import { gridOf, regionOf } from "../design/grid";
import { mainPlaces, missingPlace, pickLayout, roomOf, textPlaces, titlePlace } from "../design/layouts";
import type { LayoutKind, Place } from "../design/layouts";
import { evenParts } from "../drawing/parts";
import { tableParts } from "../drawing/table";
import { drawCover, drawQuote, isCover } from "./covers";
import type { Content, Point, SlideRequest } from "./forms";
import { listHeight, pointParagraphs, sizesIn, TEXT_SIZES } from "./lists";
import { writeNotes } from "./notes";
import { Page } from "./page";
import type { Workshop } from "./page";
import { drawTiles, GAP } from "./tiles";

/** Height of the figures above another content. */
const TILES_ABOVE = 116;
/** Below this size a list goes on the next slide instead. */
const READABLE = 16;

/** The title of a slide: its own, else that of its chart or of its table. */
function titleOf(slide: SlideRequest, language: Language): string {
  if (slide.title) return slide.title;
  if (slide.kind === "agenda" || slide.kind === "closing") return labels(language)[slide.kind];
  const content = slide.contents[0]?.content;
  if (content?.form === "chart") return content.chart.title;
  if (content?.form === "table") return content.caption;
  return content?.form === "drawing" ? content.title : "";
}

/** The two sides of a slide are named: they stand under a heading each. */
const isCompared = ({ kind, contents }: SlideRequest): boolean =>
  contents.length === 2 && (kind === "comparison" || contents.some((c) => c.heading));

/** The layouts a slide would like, by what it holds. */
function layoutsFor(slide: SlideRequest, title: string): LayoutKind[] {
  const drawn = ["tiles", "timeline", "process", "drawing", "picture"];
  const [one, two] = slide.contents;
  if (!title) return ["blank", "plain", "content"];
  if (one === undefined || (two === undefined && drawn.includes(one.content.form)))
    return ["plain", "content"];
  if (two === undefined) return ["content", "plain"];
  if (one.content.form === "tiles") return ["plain", "content"];
  return isCompared(slide) ? ["comparison", "two", "plain"] : ["two", "content"];
}

/** Where a content goes: under the title the slides share, else in the places of the layout that suits it. */
function frameOf({ deck, house }: Workshop, kinds: readonly LayoutKind[], isTitled: boolean) {
  if (house && isTitled) return { house, layout: house.layout, room: house.body, places: [], main: () => [] };
  const layout = pickLayout(deck.layouts, kinds);
  const main = (count: number): Place[] => mainPlaces(layout, count);
  return { layout, room: regionOf(deck, isTitled), places: textPlaces(layout), main };
}

/** Draws one slide on the deck, last or before another one. */
async function drawSlide(slide: SlideRequest, shop: Workshop, before?: SlideEntry): Promise<SlideEntry> {
  const { deck, language } = shop;
  if (slide.kind === "quote") return drawQuote(slide, shop).finish(slide.where, before);
  const title = titleOf(slide, language);
  if (isCover(slide.kind)) return drawCover(slide, slide.kind, title, shop).finish(slide.where, before);
  const frame = frameOf(shop, layoutsFor(slide, title), title !== "");
  const { layout, house, main } = frame;
  const page = new Page(shop, layout, title);
  const place = titlePlace(layout) ?? missingPlace("title", gridOf(deck.size).title, 28);
  if (house) page.wear(house, title);
  else if (title) page.fill(place, [inlineRuns(title)]);
  const room = page.takeaway(slide.takeaway, frame.room);
  const [one, two] = slide.contents;
  if (one && !two) await page.draw(one.content, page.caption(one.heading, room), main(1)[0]);
  else if (one && two && one.content.form === "tiles") {
    const top = TILES_ABOVE + GAP;
    drawTiles(page, one.content.tiles, { ...room, height: TILES_ABOVE }, true);
    await page.draw(two.content, { ...room, y: room.y + top, height: room.height - top });
  } else if (isCompared(slide)) await compare(page, slide, room, frame.places);
  else if (one && two) await sideBySide(page, [one.content, two.content], room, main(2));
  return page.finish(slide.where, before);
}

/** Two contents side by side, or one above the other on an upright page: a figure takes more room than the words, which stand at mid-height beside it. */
async function sideBySide(
  page: Page,
  contents: readonly [Content, Content],
  room: Box,
  places: readonly Place[],
): Promise<void> {
  const isUpright = room.height > room.width;
  const [start, length] = isUpright ? (["y", "height"] as const) : (["x", "width"] as const);
  const [first, second] = contents.map(({ form }) => form === "points" || form === "prose");
  const gap = 32;
  const free = room[length] - gap;
  const size = free * (first === second ? 0.5 : first ? 0.42 : 0.58);
  const boxes = [
    { ...room, [length]: size },
    { ...room, [start]: room[start] + size + gap, [length]: free - size },
  ];
  for (const [i, content] of contents.entries()) {
    const isBeside = !isUpright && first !== second && (i === 0 ? first : second);
    await page.draw(content, boxes[i] ?? room, places[i], isBeside ? "ctr" : undefined);
  }
}

/** Height of the headings of two sides, and the space around what stands under them. */
const HEADING = 40;
const PADDING = 16;

/** Two sides in cards under a heading each, as high as the longest needs. */
async function compare(page: Page, slide: SlideRequest, room: Box, places: readonly Place[]): Promise<void> {
  const { theme, canvas } = page;
  const sides = columnsOf(room, 2, 28);
  const lists = slide.contents.map(({ content }) => (content.form === "points" ? content.points : null));
  const width = (sides[0]?.width ?? 0) - PADDING * 2;
  // A comparison layout has two headings above two contents.
  const isMade = places.length === 4;
  const place = isMade ? places[2] : undefined;
  const at = (points: readonly Point[], size: number) =>
    pointParagraphs(points, size, { place, spread: size * 0.25 });
  const need = (size: number): number =>
    Math.max(0, ...lists.map((points) => (points ? listHeight(at(points, size), width, theme, place) : 0)));
  const most = room.height - HEADING - PADDING * 2;
  const size = fitSize(sizesIn(place, TEXT_SIZES.slice(2)), most, need);
  page.hold(need(size), most, size);
  const isListed = lists.every((points) => points !== null);
  const height = isListed ? Math.min(most, Math.max(need(size) + 6, room.height * 0.55)) : most;
  for (const [i, { heading, content }] of slide.contents.entries()) {
    const side = sides[i];
    if (side === undefined) continue;
    const top = { ...side, height: HEADING };
    const card = { ...side, y: side.y + HEADING, height: height + PADDING * 2 };
    const [title, body] = isMade ? [places[i], places[i + 2]] : [];
    if (title) page.write([{ runs: inlineRuns(heading) }], roomOf({ ...title, box: top }), title);
    else
      canvas.shape(top, {
        name: "Heading",
        fill: theme.accentSoft,
        anchor: "ctr",
        insets: [PADDING, 0, PADDING, 0],
        text: [{ runs: inlineRuns(heading), size: 20, bold: true, color: theme.ink }],
      });
    if (content.form === "points" && body)
      page.write(at(content.points, size), roomOf({ ...body, box: card }), body);
    else {
      canvas.shape(card, { name: "Card", fill: theme.surface });
      await page.draw(content, { x: card.x + PADDING, y: card.y + PADDING, width, height });
    }
  }
}

/** The parts of a numbered list, each with the number its first point goes on from. */
function numberedOn(parts: readonly Point[][], numbered: number | undefined): Content[] {
  let next = numbered;
  return parts.map((points) => {
    const from = next;
    if (from === undefined) return { form: "points", points };
    next = from + points.filter(({ level }) => level === 0).length;
    return { form: "points", points, numbered: from };
  });
}

/** A list cut between two points of the first level, into as few parts as it takes and of about the same height. */
function listParts(points: readonly Point[], room: Box, theme: Theme, place: Place | undefined): Point[][] {
  const starts = points.flatMap((p, i) => (p.level === 0 || i === 0 ? [i] : []));
  const size = Math.min(READABLE, place?.size ?? READABLE);
  const paragraphs = pointParagraphs(points, size, { place });
  // Each point is measured once; the space above it counts when another one stands over it.
  const blocks = starts.map((start, i) => ({
    points: points.slice(start, starts[i + 1]),
    before: paragraphs[start]?.before ?? 0,
    height: listHeight(paragraphs.slice(start, starts[i + 1]), room.width, theme, place),
  }));
  return evenParts(blocks, room.height).map((part) => part.flatMap((block) => block.points));
}

/** The slide, or the several it takes when its list or its table is too long for one. */
function pagesOf(slide: SlideRequest, shop: Workshop): SlideRequest[] {
  const [only, second] = slide.contents;
  if (only === undefined || second !== undefined) return [slide];
  const { theme, notes, language } = shop;
  const { content } = only;
  const title = titleOf(slide, language);
  const { room: box, main } = frameOf(shop, ["content"], true);
  const room = { ...box, height: box.height - (slide.takeaway ? 64 : 0) };
  const [place] = main(1);
  const parts: Content[] =
    content.form === "table"
      ? tableParts(content.grid, room, theme.bodyFont).map((grid) => ({
          ...content,
          grid,
          caption: content.caption === title ? "" : content.caption,
        }))
      : content.form === "points"
        ? numberedOn(listParts(content.points, room, theme, place), content.numbered)
        : [content];
  if (parts.length === 1) return [slide];
  notes.fix(`${slide.where}: too long for one slide, continued on ${parts.length} slides`);
  return parts.map((part, i) => ({
    ...slide,
    title: `${title} (${i + 1}/${parts.length})`,
    takeaway: i === parts.length - 1 ? slide.takeaway : "",
    notes: i === 0 ? slide.notes : "",
    contents: [{ ...only, content: part }],
  }));
}

/** Gives the sections of a deck the number the agenda has for them, else their rank when there are several. */
export function numberSections(slides: readonly SlideRequest[]): void {
  const plain = (runs: readonly Run[]): string => fold(runs.map((run) => run.text).join(""));
  const agenda = slides
    .filter((slide) => slide.kind === "agenda")
    .flatMap((slide) => slide.contents)
    .flatMap(({ content }) => (content.form === "points" ? content.points.filter((p) => p.level === 0) : []))
    .map((point) => plain(point.runs));
  const sections = slides.filter((slide) => slide.kind === "section");
  if (sections.some((slide) => /^\W*\d/u.test(slide.title))) return;
  for (const [i, slide] of sections.entries()) {
    const at = agenda.indexOf(plain(inlineRuns(slide.title)));
    if (at >= 0) slide.number = at + 1;
    else if (agenda.length === 0 && sections.length > 1) slide.number = i + 1;
  }
}

/** Draws slides on a deck, in order, before one of its slides or at its end; returns how many it took. */
export async function drawSlides(
  slides: readonly SlideRequest[],
  shop: Workshop,
  before?: SlideEntry,
): Promise<number> {
  let drawn = 0;
  for (const slide of slides)
    for (const page of pagesOf(slide, shop)) {
      const { part } = await drawSlide(page, shop, before);
      if (page.notes) writeNotes(shop.deck, part, page.notes, shop.language);
      drawn += 1;
    }
  return drawn;
}
