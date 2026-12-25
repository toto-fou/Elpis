// SPDX-License-Identifier: MIT
/** packages/office/src/slides/operations/editor.ts — what every change to a deck relies on: its slides under the numbers of before the call, the place of those that are added, the design they are drawn in, all its texts. */
import { readTheme } from "../../design/theme";
import type { Context } from "../../input/context";
import { fold, plainText, spread, wholeNumber } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { operationOn } from "../../input/operations";
import type { Asked } from "../../input/operations";
import type { OfficePackage } from "../../ooxml/package";
import { descendants } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { rewriteShown } from "../../sheets/content/embedded-chart";
import type { Language } from "../../text/language";
import { rewriteDrawn } from "../../text/drawn";
import type { Rewritable } from "../../text/operations";
import type { Change } from "../../text/replace";
import { houseOf } from "../content/house";
import type { Workshop } from "../content/page";
import { describeShape, shapesOf } from "../content/shapes";
import type { Shape } from "../content/shapes";
import { shapeText } from "../deck";
import type { Deck, SlideEntry } from "../deck";
import type { TextWriter } from "../drawing/text";

export class Editor implements Rewritable {
  readonly deck: Deck;
  readonly file: OfficePackage;
  readonly language: Language;
  readonly notes: Notes;
  readonly context: Context;
  /** The slides as the call numbers them, whatever was added or moved since. */
  private readonly numbered: readonly SlideEntry[];
  /** The shapes of these slides, as the call numbers them too. */
  private readonly shapes = new Map<XmlElement, Shape[]>();
  /** Those that go: they keep their place until all is done. */
  private readonly gone = new Set<XmlElement>();
  /** What was last put after a slide: the next one goes after it. */
  private readonly tails = new Map<XmlElement, XmlElement>();
  private known: Workshop | undefined;

  constructor(deck: Deck, language: Language, notes: Notes, context: Context) {
    this.deck = deck;
    this.file = deck.file;
    this.language = language;
    this.notes = notes;
    this.context = context;
    this.numbered = deck.slides;
  }

  /** What draws in the design of this deck, read once. */
  get shop(): Workshop {
    if (this.known) return this.known;
    const { deck, language, notes, context } = this;
    const { palette, slides } = deck;
    const around = slides.flatMap(({ part }) => shapesOf(deck.file.xml(part)));
    const [footer] = around.filter(({ place }) => place === "ftr");
    this.known = {
      deck,
      language,
      notes,
      context,
      theme: readTheme("", notes, palette),
      isOurs: palette.isOurs,
      house: houseOf(deck),
      footer: footer ? shapeText(footer.element) : "",
      numbered: around.some(({ place }) => place === "sldNum") || slides.length === 0,
    };
    return this.known;
  }

  /** The slides that stay, in the order they now have. */
  get slides(): SlideEntry[] {
    return this.deck.slides.filter(({ element }) => !this.gone.has(element));
  }

  /** The number a slide now has. */
  numberOf({ element }: SlideEntry): number {
    return this.slides.findIndex((slide) => slide.element === element) + 1;
  }

  /** A slide by its number. */
  slide(given: unknown, asked: Asked<never>): SlideEntry {
    const slide = this.placeOf(given, asked);
    if (!this.gone.has(slide.element)) return slide;
    throw asked.refuse(`slide ${plainText(given)} was deleted by an earlier operation`, {
      code: "bad_index",
      fix: "all the numbers of a call are those of before it",
    });
  }

  /** The slides an operation names: 4, [2, 3], "2-4". */
  slidesIn(given: unknown, asked: Asked<never>): SlideEntry[] {
    return [...new Set(spread(given).map((one) => this.slide(one, asked)))];
  }

  /** A slide, even one that goes: its place is still known. */
  private placeOf(given: unknown, asked: Asked<never>): SlideEntry {
    const slide = this.numbered[(wholeNumber(given) ?? 0) - 1];
    if (slide) return slide;
    throw asked.refuse(`slide ${plainText(given)} does not exist`, {
      code: "bad_index",
      fix: `slides are numbered 1 to ${this.numbered.length}, as pptx_read gives them before the call`,
    });
  }

  /** The shapes shown on a slide, under the numbers of before the call: one that takes the place of another has its number. */
  shapesIn({ element, part }: SlideEntry): Shape[] {
    const { file } = this;
    const known =
      this.shapes.get(element) ??
      shapesOf(file.xml(part)).filter((shape) => describeShape(file, part, shape, true) !== null);
    this.shapes.set(element, known);
    return known;
  }

  /** Forgets a shape that is no longer on its slide. */
  forget({ element }: SlideEntry, gone: XmlElement | undefined): void {
    const left = this.shapes.get(element)?.filter((shape) => shape.element !== gone);
    if (left) this.shapes.set(element, left);
  }

  /** Puts slides where an operation says, at the end when it does not; what goes after the same one twice stays in the order it was asked. `moved` are those that are on their way. */
  async place(
    asked: Asked<"before" | "after">,
    put: (before?: SlideEntry) => void | Promise<void>,
    moved: readonly SlideEntry[] = [],
  ): Promise<void> {
    const { slides } = this.deck;
    const isMoved = (slide: SlideEntry): boolean => moved.some(({ element }) => element === slide.element);
    const from = (element: XmlElement, next = 0): SlideEntry | undefined =>
      slides.slice(slides.findIndex((s) => s.element === element) + next).find((s) => !isMoved(s));
    let [before, anchor]: [SlideEntry | undefined, XmlElement | undefined] = [undefined, undefined];
    for (const side of ["before", "after"] as const) {
      if (!asked.has(side)) continue;
      const word = fold(asked.fields[side]);
      if (["start", "debut", "beginning", "first", "0"].includes(word)) before = slides[0];
      else if (!["end", "fin", "last"].includes(word)) {
        const slide = this.placeOf(asked.fields[side], asked);
        if (side === "after") anchor = slide.element;
        before =
          side === "before" ? from(slide.element) : from(this.tails.get(slide.element) ?? slide.element, 1);
      }
      break;
    }
    await put(before);
    const now = this.deck.slides;
    const end = before ? now.findIndex(({ element }) => element === before.element) : now.length;
    const last = now[end - 1];
    if (anchor && last) this.tails.set(anchor, last.element);
  }

  /** Moves a slide before another one, or to the end. */
  move(slide: SlideEntry, before?: SlideEntry): void {
    for (const [anchor, tail] of this.tails) if (tail === slide.element) this.tails.delete(anchor);
    this.deck.move(slide, before);
  }

  /** Takes slides away; their place stays known until the end. */
  remove(slides: readonly SlideEntry[]): void {
    for (const { element } of slides) this.gone.add(element);
  }

  /** What writes the words of a slide, with the addresses they link to. */
  writerIn({ part }: SlideEntry): TextWriter {
    const link = (address: string): string => this.file.relate(part, "hyperlink", address, true);
    return { theme: this.shop.theme, language: this.language, link };
  }

  async rewrite(change: Change): Promise<number> {
    const { file } = this;
    let count = 0;
    const models = new Set<string>();
    for (const { part } of this.slides) {
      const layout = file.first(part, "slideLayout");
      for (const model of [layout, layout && file.first(layout, "slideMaster")]) if (model) models.add(model);
      for (const name of [part, file.first(part, "notesSlide")]) {
        if (name === undefined) continue;
        const changed = rewriteDrawn(file.xml(name), change);
        if (changed > 0) file.edit(name);
        count += changed;
      }
      count += await rewriteShown(file, part, change);
    }
    // What a model draws is seen on its slides; its places only say what to write there.
    for (const model of models)
      for (const shape of descendants(file.xml(model), "p:sp")) {
        const changed = [...descendants(shape, "p:ph")].length > 0 ? 0 : rewriteDrawn(shape, change);
        if (changed > 0) file.edit(model);
        count += changed;
      }
    return count;
  }

  /** Clears what the operations left, once all is done. */
  finish(): void {
    const leaving = this.deck.slides.filter(({ element }) => this.gone.has(element));
    if (leaving.length > 0) this.deck.remove(leaving);
  }
}

/** A text that may be empty, but not left out. */
export function textIn<Name extends string>(asked: Asked<Name>, name: Name, example: unknown): string {
  const given = asked.fields[name];
  if (given === undefined || given === null)
    throw asked.refuse(`'${name}' is required`, { fix: `add '${name}', "" to leave it empty`, example });
  return asked.text(name);
}

/** An operation on this format, held to the fields it names. */
export const operation = operationOn<Editor>();
