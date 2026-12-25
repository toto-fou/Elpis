// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/sections.ts — the pages a document is printed on: their size, their margins, their columns. */
import { choose, isEmpty, isFields, plainText, rename } from "../../input/fields";
import type { Aliases, Fields, Notes } from "../../input/fields";
import { child, childElements, put, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { twips } from "../design/look";
import { pageOf } from "../document";
import type { Page } from "../document";

const CENTIMETER = 72 / 2.54;
const LENGTHS: Readonly<Record<string, number>> = { cm: 1, mm: 0.1, in: 2.54 };
/** Width and height of the papers, in points. */
const PAPERS = {
  A4: [595.3, 841.9],
  A3: [841.9, 1190.55],
  A5: [419.55, 595.3],
  Letter: [612, 792],
  Legal: [612, 1008],
} as const;
const PAPER_NAMES = {
  A4: ["a_4", "din_a4"],
  A3: ["a_3"],
  A5: ["a_5"],
  Letter: ["us_letter", "lettre"],
  Legal: ["us_legal"],
};
export const PAGE_FIELDS = {
  size: ["format", "paper", "taille"],
  orientation: ["orient", "sens"],
  margins_cm: ["margins", "margin", "marges", "margin_cm"],
} satisfies Aliases;
const ORIENTATIONS = { portrait: ["vertical"], landscape: ["paysage", "horizontal"] };
const SECTION_ORDER = [
  "w:headerReference",
  "w:footerReference",
  "w:footnotePr",
  "w:endnotePr",
  "w:type",
  "w:pgSz",
  "w:pgMar",
  "w:paperSrc",
  "w:pgBorders",
  "w:lnNumType",
  "w:pgNumType",
  "w:cols",
  "w:formProt",
  "w:vAlign",
  "w:noEndnote",
  "w:titlePg",
  "w:textDirection",
  "w:bidi",
  "w:rtlGutter",
  "w:docGrid",
  "w:printerSettings",
  "w:sectPrChange",
];

const turned = ({ width, height, top, right, bottom, left }: Page): Page => ({
  width: height,
  height: width,
  top: right,
  right: bottom,
  bottom: left,
  left: top,
});

/** The page asked: "A4 landscape", or {size, orientation, margins_cm}; what is not said is as it is `now`. */
export function readPage(given: unknown, notes: Notes, now?: Page): Page {
  const words = typeof given === "string" ? given.split(/[\s,;_-]+/u) : [];
  const asked: Fields = isFields(given)
    ? rename(given, PAGE_FIELDS, notes, "page.")
    : { size: words[0], orientation: words[1] };
  const size = choose(asked["size"], PAPER_NAMES, notes, "page.size");
  const known = now ? [now.width, now.height] : PAPERS.A4;
  const [short = 0, long = 0] = [...(size ? PAPERS[size] : known)].sort((a, b) => a - b);
  const turn = choose(asked["orientation"], ORIENTATIONS, notes, "page.orientation");
  const isWide = turn ? turn === "landscape" : now !== undefined && now.width > now.height;
  const usual = Math.min(2.5 * CENTIMETER, short * 0.12);
  const margins = asked["margins_cm"];
  const side = (name: "top" | "right" | "bottom" | "left", otherwise: number): number => {
    const given = isFields(margins) ? margins[name] : margins;
    const usual = now?.[name] ?? otherwise;
    if (isEmpty(given)) return usual;
    const [, digits = "", unit = "cm"] =
      /^\s*(\d+(?:[.,]\d+)?)\s*(cm|mm|in)?\s*$/iu.exec(plainText(given)) ?? [];
    const length = Number(digits.replace(",", ".")) * (LENGTHS[unit.toLowerCase()] ?? 1);
    if (digits && length < 10) return length * CENTIMETER;
    notes.warn(`page.margins_cm '${plainText(given)}' is not a margin in centimetres: it stays as it was`);
    return usual;
  };
  return {
    width: isWide ? long : short,
    height: isWide ? short : long,
    top: side("top", usual),
    right: side("right", usual),
    bottom: side("bottom", usual * 0.88),
    left: side("left", usual),
  };
}

/** The section properties of a page. */
export const sectionElement = (page: Page): XmlElement =>
  x("w:sectPr", null, [
    x("w:pgSz", {
      "w:w": twips(page.width),
      "w:h": twips(page.height),
      "w:orient": page.width > page.height ? "landscape" : null,
    }),
    x("w:pgMar", {
      "w:top": twips(page.top),
      "w:right": twips(page.right),
      "w:bottom": twips(page.bottom),
      "w:left": twips(page.left),
      "w:header": twips(Math.min(34, page.top * 0.5)),
      "w:footer": twips(Math.min(30, page.bottom * 0.5)),
      "w:gutter": 0,
    }),
    x("w:cols", { "w:space": 708 }),
  ]);

export const putInSection = (section: XmlElement, element: XmlElement): void => {
  put(section, element, SECTION_ORDER);
};

/** Gives a section another page: what it says beyond its size and its margins stays. */
export function resize(section: XmlElement, old: Page, now: Page): void {
  for (const element of childElements(sectionElement(now))) {
    const known = child(section, element.name);
    if (element.name === "w:cols") continue;
    if (element.name === "w:pgMar" && known) {
      const changed = (["top", "right", "bottom", "left"] as const)
        .filter((side) => now[side] !== old[side])
        .map((side) => [`w:${side}`, element.attributes[`w:${side}`] ?? ""] as const);
      known.attributes = { ...element.attributes, ...known.attributes, ...Object.fromEntries(changed) };
    } else putInSection(section, element);
  }
}

/** A section for the blocks of a zone: the page turned, or the text in columns. */
export function zoneSection(section: XmlElement, about: string): XmlElement | null {
  const page = pageOf(section);
  const [, columns] =
    /\bcol(?:umn|onne)?s?\D{0,3}([234])\b/iu.exec(about) ?? /\b([234])\s*col/iu.exec(about) ?? [];
  if (columns) {
    const zone = sectionElement(page);
    putInSection(zone, x("w:type", { "w:val": "continuous" }));
    putInSection(zone, x("w:cols", { "w:num": columns, "w:space": twips(24) }));
    return zone;
  }
  const wide = /landscape|paysage/iu.test(about);
  if (!wide && !/portrait/iu.test(about)) return null;
  return sectionElement(wide === page.width > page.height ? page : turned(page));
}
