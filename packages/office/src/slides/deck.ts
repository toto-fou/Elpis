// SPDX-License-Identifier: MIT
/** packages/office/src/slides/deck.ts — a deck as its slides in order: a new one in our design or in that of a template, or one opened to be read or changed. */
import { colorOf, OUR_THEME, paletteOf } from "../design/theme-part";
import { difference, toLch } from "../design/color";
import type { Hex } from "../design/color";
import type { Palette, Slots, Theme } from "../design/theme";
import { OfficeError } from "../input/error";
import { OfficePackage } from "../ooxml/package";
import {
  child,
  childElements,
  descendants,
  path,
  put,
  removeChildren,
  textOf,
  x,
  xmlText,
} from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import { EMU } from "../design/paint";
import type { Language } from "../text/language";
import { firstOf, isTitle, layoutFor, placeholderOf, readLayouts } from "./design/layouts";
import type { Layout } from "./design/layouts";
import { blankDeck, PRESENTATION_ORDER, SLIDE_TYPE } from "./design/master";
import type { SIZES } from "./design/grid";

export interface SlideEntry {
  part: string;
  /** Its element in the list of slides. */
  element: XmlElement;
}

/** What belongs to one slide only: a copy of the slide has its own. */
const OWN_PARTS = new Set([
  "chart",
  "chartEx",
  "package",
  "chartStyle",
  "chartColorStyle",
  "chartUserShapes",
  "notesSlide",
  "diagramData",
  "diagramDrawing",
  "oleObject",
]);
/** What leads to another slide, by a click or by the mouse over it. */
const LINKS = ["a:hlinkClick", "a:hlinkMouseOver", "a:hlinkHover"];
const SHOWN_PARTS = new Set(["chart", "chartEx", "image", "hyperlink"]);

export class Deck {
  readonly file: OfficePackage;
  readonly main: string;
  readonly layouts: Layout[];

  /** Slides were added, moved or removed: their numbers have changed. */
  private isRenumbered = false;
  /** Those that were added or moved: they belong to the section they are now in. */
  private readonly placed = new Set<XmlElement>();
  /** The colour its slides were drawn in, before a template lost them. */
  private dominant: Hex | undefined;

  private constructor(file: OfficePackage, main: string) {
    this.file = file;
    this.main = main;
    this.layouts = readLayouts(file, main);
  }

  static create(theme: Theme, language: Language, size: keyof typeof SIZES): Deck {
    const file = blankDeck(theme, language, size);
    return new Deck(file, file.first("", "officeDocument") ?? "");
  }

  static open(bytes: Uint8Array): Deck {
    const file = OfficePackage.open(bytes);
    const main = file.first("", "officeDocument");
    if (main === undefined || !/presentationml|ms-powerpoint/u.test(file.contentType(main)))
      throw new OfficeError("the file is not a PowerPoint deck", {
        code: "wrong_format",
        fix: "give a .pptx, .potx or .ppsx file (.ppt is not read: save it as .pptx first)",
      });
    return new Deck(file, main);
  }

  /** The design of a deck, without its slides. */
  static fromTemplate(bytes: Uint8Array): Deck {
    const deck = Deck.open(bytes);
    deck.file.makePlain();
    const own = ["p:custShowLst", "p:modifyVerifier", "p:extLst"];
    removeChildren(deck.file.edit(deck.main), ({ name }) => own.includes(name));
    deck.dominant = deck.palette.accent;
    deck.remove(deck.slides);
    return deck;
  }

  /** The colour the slides are mostly drawn in: many decks have it in their slides, not in their theme. */
  private mostUsed(slots: Slots): Hex | undefined {
    const uses = new Map<Hex, number>();
    for (const { part } of this.slides) {
      // The style of a shape names the first accent even when the shape has colours of its own.
      const text = this.file.text(part).replace(/<p:style>.*?<\/p:style>/gsu, "");
      for (const [, slot, hex = ""] of text.matchAll(/Clr val="(?:(accent[1-6])|([0-9a-f]{6}))"/giu)) {
        const color = slot ? slots[slot as keyof Slots] : hex.toUpperCase();
        if (toLch(color)[1] > 0.06) uses.set(color, (uses.get(color) ?? 0) + 1);
      }
    }
    const near = (color: Hex): number =>
      [...uses].reduce((sum, [other, count]) => sum + (difference(color, other) < 3 ? count : 0), 0);
    const [best] = [...uses.keys()].sort(
      (a, b) => near(b) - near(a) || (uses.get(b) ?? 0) - (uses.get(a) ?? 0),
    );
    return best !== undefined && near(best) >= 3 ? best : undefined;
  }

  /** What the slides for content look like: their colours as the master maps them, their background, their fonts. */
  get palette(): Palette & { isOurs: boolean } {
    const { file } = this;
    const layout = layoutFor(this.layouts, "content") ?? this.layouts[0];
    const master = layout && file.first(layout.part, "slideMaster");
    const theme = master && file.first(master, "theme");
    if (!theme) throw new OfficeError("the deck has no slide master", { code: "bad_file" });
    const [page, base, look] = [file.xml(layout.part), file.xml(master), file.xml(theme)];
    const mapping = path(page, "p:clrMapOvr", "a:overrideClrMapping") ?? child(base, "p:clrMap");
    const palette = paletteOf(look, mapping?.attributes);
    const background = firstOf([page, base], (root) => {
      const drawn = path(root, "p:cSld", "p:bg");
      return colorOf(path(drawn, "p:bgPr", "a:solidFill") ?? child(drawn, "p:bgRef"), palette.slots);
    });
    const isOurs = look.attributes["name"] === OUR_THEME;
    const accent = this.dominant ?? (isOurs ? undefined : this.mostUsed(palette.slots));
    return {
      ...palette,
      ...(accent ? { accent } : {}),
      background: background ?? palette.background,
      isOurs,
    };
  }

  /** Size of the slides, in points. */
  get size(): readonly [width: number, height: number] {
    const { cx, cy } = child(this.file.xml(this.main), "p:sldSz")?.attributes ?? {};
    return [Number(cx ?? 12_192_000) / EMU, Number(cy ?? 6_858_000) / EMU];
  }

  get slides(): SlideEntry[] {
    return childElements(child(this.file.xml(this.main), "p:sldIdLst"), "p:sldId").flatMap((element) => {
      const part = this.file.related(this.main, element.attributes["r:id"]);
      return part === undefined ? [] : [{ part, element }];
    });
  }

  /** The list of slides, about to change. */
  private get list(): XmlElement {
    this.isRenumbered = true;
    const root = this.file.edit(this.main);
    return child(root, "p:sldIdLst") ?? put(root, x("p:sldIdLst"), PRESENTATION_ORDER);
  }

  /** Lists a slide in the deck, last or before another one. */
  add(part: string, before?: SlideEntry): SlideEntry {
    const { list } = this;
    const ids = childElements(list).map((s) => Number(s.attributes["id"]));
    const element = x("p:sldId", {
      id: Math.max(255, ...ids) + 1,
      "r:id": this.file.relate(this.main, "slide", part),
    });
    const at = before ? list.children.indexOf(before.element) : -1;
    list.children.splice(at < 0 ? list.children.length : at, 0, element);
    this.placed.add(element);
    return { part, element };
  }

  /** The part of a new slide; its content is set by the caller, then it is listed with `add`. */
  reserve(layout: Layout): string {
    const part = this.file.free("ppt/slides/slide{n}.xml");
    this.file.set(part, x("p:sld"), SLIDE_TYPE);
    this.file.relate(part, "slideLayout", layout.part);
    return part;
  }

  /** Removes slides, and everything only they used. */
  remove(entries: readonly SlideEntry[]): void {
    const { list, file, main } = this;
    const parts = new Set(entries.map((entry) => entry.part));
    const gone = new Set(entries.map((entry) => entry.element.attributes["r:id"]));
    const isGone = (listed: XmlElement): boolean => gone.has(listed.attributes["r:id"]);
    // The shows made of some of the slides list them too.
    for (const listed of [list, ...descendants(file.xml(main), "p:sldLst")]) removeChildren(listed, isGone);
    for (const { element } of entries) file.unrelate(main, element.attributes["r:id"] ?? "");
    // The links to a slide that is gone lead nowhere.
    for (const { part } of this.slides)
      for (const { id } of file.relations(part).filter((r) => parts.has(r.target))) {
        file.unrelate(part, id);
        for (const link of descendants(file.edit(part), LINKS))
          if (link.attributes["r:id"] === id)
            Object.assign(link.attributes, { "r:id": "", action: "ppaction://noaction" });
      }
    file.prune();
  }

  /** Adds a copy of a slide after it, with charts and notes of its own. */
  duplicate(entry: SlideEntry): SlideEntry {
    const { file } = this;
    const part = file.copy(entry.part, OWN_PARTS);
    for (const { id } of file.relations(part).filter((r) => r.kind === "comments")) file.unrelate(part, id);
    const notes = file.first(part, "notesSlide");
    const back = file.relations(notes).find((r) => r.kind === "slide");
    if (notes && back) {
      file.unrelate(notes, back.id);
      file.relate(notes, "slide", part);
    }
    const { slides } = this;
    return this.add(part, slides[slides.findIndex((s) => s.element === entry.element) + 1]);
  }

  /** Forgets the pictures, the charts and the links a slide no longer shows. */
  dropUnused({ part }: SlideEntry): void {
    const { file } = this;
    const text = xmlText(file.xml(part));
    for (const { id } of file.relations(part).filter((r) => SHOWN_PARTS.has(r.kind)))
      if (!text.includes(`"${id}"`)) file.unrelate(part, id);
    file.prune();
  }

  /** Moves a slide before another one, or to the end. */
  move({ element }: SlideEntry, before?: SlideEntry): void {
    const { list } = this;
    if (before?.element === element) return;
    list.children = list.children.filter((n) => n !== element);
    const at = before ? list.children.indexOf(before.element) : list.children.length;
    list.children.splice(at, 0, element);
    this.placed.add(element);
  }

  /** The sections of a deck follow the order of its slides: one that was added or moved joins the section it is in. */
  private refreshSections(): void {
    const [sections] = descendants(this.file.xml(this.main), "p14:sectionLst");
    if (sections === undefined) return;
    const lists = childElements(sections, "p14:section").map((s) => {
      const known = new Set(childElements(child(s, "p14:sldIdLst")).map((e) => e.attributes["id"]));
      return { section: s, known, ids: [] as XmlElement[] };
    });
    let current = lists[0];
    for (const { element } of this.slides) {
      const { id } = element.attributes;
      if (!this.placed.has(element)) current = lists.find((l) => l.known.has(id)) ?? current;
      current?.ids.push(x("p14:sldId", { id: id ?? "" }));
    }
    for (const { section, ids } of lists)
      put(section, x("p14:sldIdLst", null, ids), ["p14:sldIdLst", "p14:extLst"]);
  }

  /** The layout a slide is made on. */
  layoutOf({ part }: SlideEntry): Layout | undefined {
    const layout = this.file.first(part, "slideLayout");
    return this.layouts.find((l) => l.part === layout);
  }

  /** The text of a slide's title. */
  titleOf({ part }: SlideEntry): string {
    for (const shape of descendants(this.file.xml(part), "p:sp")) {
      if (isTitle(placeholderOf(shape)?.["type"])) return shapeText(shape).replaceAll("\n", " ").trim();
    }
    return "";
  }

  /** The bytes of the deck. */
  save(): Promise<Uint8Array> {
    if (this.isRenumbered) {
      this.refreshSections();
      this.refreshNumbers();
    }
    return this.file.write();
  }

  /** Some viewers show the number written in a slide instead of counting. */
  private refreshNumbers(): void {
    for (const [i, { part }] of this.slides.entries())
      for (const field of descendants(this.file.xml(part), "a:fld")) {
        const text = child(field, "a:t");
        if (field.attributes["type"] !== "slidenum" || !text || textOf(text) === String(i + 1)) continue;
        this.file.edit(part);
        text.children = [String(i + 1)];
      }
  }
}

/** The text of a shape, one line per paragraph, two spaces before each level under the first. */
export function shapeText(shape: XmlElement): string {
  return childElements(child(shape, "p:txBody") ?? child(shape, "a:txBody"), "a:p")
    .map((p) => "  ".repeat(Number(child(p, "a:pPr")?.attributes["lvl"] ?? 0)) + paragraphText(p))
    .join("\n");
}

function paragraphText(paragraph: XmlElement): string {
  return childElements(paragraph)
    .map((e) =>
      e.name === "a:br"
        ? "\n"
        : e.name === "a:r" || e.name === "a:fld"
          ? (child(e, "a:t")
              ?.children.filter((c) => typeof c === "string")
              .join("") ?? "")
          : "",
    )
    .join("");
}
