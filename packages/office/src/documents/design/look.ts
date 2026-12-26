// SPDX-License-Identifier: MIT
/** packages/office/src/documents/design/look.ts — the look of a text, a paragraph and a cell as Word writes it, each property at its place; colours are named by their place in the theme. */
import type { Hex } from "../../design/color";
import { placeOf } from "../../design/paint";
import type { Theme } from "../../design/theme";
import { child, childElements, path, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";

/** The value of a property, reached by the names of what holds it. */
export const valueOf = (parent: XmlElement | undefined, ...names: string[]): string | undefined =>
  path(parent, ...names)?.attributes["w:val"];

/** A property that is one value; null when there is none to give. */
const valued = (name: string, value: string | number | undefined): XmlElement | null =>
  value === undefined || value === "" ? null : x(name, { "w:val": value });

/** Whether a look that a text has or has not, such as bold, is on. */
export function isOn(properties: XmlElement | undefined, name: string): boolean {
  const property = child(properties, name);
  return property !== undefined && !/^(?:0|false|off|none)$/u.test(property.attributes["w:val"] ?? "");
}

/** Twentieths of a point, the unit of Word. */
export const twips = (points: number): number => Math.round(points * 20);

/** A width or a space of a table, given in points. */
export const measure = (name: string, points: number): XmlElement =>
  x(name, { "w:w": twips(points), "w:type": "dxa" });

/** The font of the signs most others lack. */
export const SYMBOLS = "Segoe UI Symbol";

/** Order of the properties of a paragraph. */
export const PARAGRAPH_ORDER =
  "pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange"
    .split(" ")
    .map((name) => `w:${name}`);

export interface TextLook {
  /** A character style. */
  style?: string | undefined;
  /** The font of the titles, that of the texts, or one by its name. */
  font?: "major" | "minor" | { name: string };
  /** In points. */
  size?: number;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  underline?: boolean;
  highlight?: boolean;
  color?: Hex;
  fill?: Hex;
  raised?: "super" | "sub";
  language?: string;
}

/** A list by its number, and a level in it from 0. */
export interface ListPlace {
  id: number;
  level: number;
}

type Side = "top" | "left" | "bottom" | "right" | "insideH" | "insideV";
interface Border {
  color: Hex;
  /** Thickness, then space to the text, in points. */
  width: number;
  space?: number;
}
export type Borders = Partial<Record<Side, Border | null>>;

export interface ParagraphLook {
  /** The properties of another paragraph, copied: nothing else is then said of this one. */
  like?: XmlElement | undefined;
  style?: string | undefined;
  /** Width of its lines, in points: a picture in one is no wider. */
  room?: number;
  keepNext?: boolean;
  keepLines?: boolean;
  newPage?: boolean;
  numbering?: ListPlace | undefined;
  borders?: Borders;
  fill?: Hex;
  tabs?: readonly { at: number; kind: "left" | "right"; dots?: boolean }[];
  /** Space above and below, in points; lines, in heights of a line. */
  before?: number;
  after?: number;
  line?: number;
  left?: number;
  right?: number;
  hanging?: number;
  /** No space between two paragraphs of this style. */
  tight?: boolean;
  align?: "left" | "center" | "right" | undefined;
  /** Level in the outline, from 0. */
  outline?: number;
}

const NAMES: Readonly<Record<string, string>> = {
  bg1: "background1",
  tx1: "text1",
  bg2: "background2",
  tx2: "text2",
};

/** A colour under the attribute `value`, and its place in the theme under those that start with `theme`. */
function colorAttributes(
  theme: Theme,
  hex: Hex,
  value: string,
  [place, change]: readonly [string, string] = ["w:themeColor", "w:theme"],
): Record<string, string | null> {
  const [slot, kept = 100, added = 0] = placeOf(theme, hex) ?? [];
  const byte = Math.round(kept * 2.55)
    .toString(16)
    .toUpperCase()
    .padStart(2, "0");
  return {
    [value]: hex,
    [place]: slot === undefined ? null : (NAMES[slot] ?? slot),
    [`${change}Tint`]: added > 0 ? byte : null,
    [`${change}Shade`]: added === 0 && kept < 100 ? byte : null,
  };
}

export const shading = (theme: Theme, fill: Hex): XmlElement =>
  x("w:shd", {
    "w:val": "clear",
    "w:color": "auto",
    ...colorAttributes(theme, fill, "w:fill", ["w:themeFill", "w:themeFill"]),
  });

const SIDES: readonly Side[] = ["top", "left", "bottom", "right", "insideH", "insideV"];

/** Borders under the name of what they surround; null takes one away. */
export const bordersElement = (name: string, borders: Borders, theme: Theme): XmlElement =>
  x(
    name,
    null,
    SIDES.map((side) => {
      const border = borders[side];
      if (border === undefined) return null;
      if (border === null) return x(`w:${side}`, { "w:val": "nil" });
      return x(`w:${side}`, {
        "w:val": "single",
        "w:sz": Math.round(border.width * 8),
        "w:space": Math.round(border.space ?? 0),
        ...colorAttributes(theme, border.color, "w:color"),
      });
    }),
  );

/** The space inside cells, in points. */
export type Margins = readonly [top: number, left: number, bottom: number, right: number];
export function marginsElement(name: string, [top, left, bottom, right]: Margins): XmlElement {
  const sides = Object.entries({ top, left, bottom, right });
  return x(
    name,
    null,
    sides.map(([side, points]) => measure(`w:${side}`, points)),
  );
}

const toggle = (name: string, value: boolean | undefined): XmlElement | null =>
  value === undefined ? null : x(name, value ? null : { "w:val": "0" });

function fontsElement(font: TextLook["font"]): XmlElement | null {
  if (font === undefined) return null;
  if (typeof font === "object")
    return x("w:rFonts", { "w:ascii": font.name, "w:hAnsi": font.name, "w:cs": font.name });
  return x("w:rFonts", {
    "w:asciiTheme": `${font}HAnsi`,
    "w:eastAsiaTheme": `${font}EastAsia`,
    "w:hAnsiTheme": `${font}HAnsi`,
    "w:cstheme": `${font}Bidi`,
  });
}

/** The properties of a text; null when it has none of its own. */
export function textProperties(look: TextLook, theme: Theme): XmlElement | null {
  const size = look.size === undefined ? undefined : Math.round(look.size * 2);
  const properties = x("w:rPr", null, [
    valued("w:rStyle", look.style),
    fontsElement(look.font),
    toggle("w:b", look.bold),
    toggle("w:bCs", look.bold),
    toggle("w:i", look.italic),
    toggle("w:iCs", look.italic),
    toggle("w:strike", look.strike),
    look.color ? x("w:color", colorAttributes(theme, look.color, "w:val")) : null,
    valued("w:sz", size),
    valued("w:szCs", size),
    look.highlight ? x("w:highlight", { "w:val": "yellow" }) : null,
    look.underline === undefined ? null : x("w:u", { "w:val": look.underline ? "single" : "none" }),
    look.fill ? shading(theme, look.fill) : null,
    look.raised ? x("w:vertAlign", { "w:val": `${look.raised}script` }) : null,
    valued("w:lang", look.language),
  ]);
  return properties.children.length > 0 ? properties : null;
}

/** The properties of a paragraph, or those of this name, first in what they are about, added when it has none; those of a row come after what it says of its table. */
export function propertiesOf(element: XmlElement, name = "w:pPr"): XmlElement {
  const known = child(element, name);
  if (known) return known;
  const properties = x(name);
  element.children.splice(child(element, "w:tblPrEx") ? 1 : 0, 0, properties);
  return properties;
}

/** Order of the properties of a cell. */
export const CELL_ORDER =
  "cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark"
    .split(" ")
    .map((name) => `w:${name}`);

/** The properties of the section a paragraph ends. */
export const sectionIn = (paragraph: XmlElement | undefined): XmlElement | undefined =>
  child(child(paragraph, "w:pPr"), "w:sectPr");

/** Puts elements first in a paragraph, after its properties. */
export function putFirst(paragraph: XmlElement, ...elements: XmlElement[]): void {
  paragraph.children.splice(child(paragraph, "w:pPr") ? 1 : 0, 0, ...elements);
}

/** An empty paragraph of an exact height, in points: Word needs one between two tables, and after the last. */
export const emptyLine = (height: number, newPage = false): XmlElement =>
  x(
    "w:p",
    null,
    x("w:pPr", null, [
      newPage ? x("w:pageBreakBefore") : null,
      x("w:spacing", { "w:before": 0, "w:after": 0, "w:line": twips(height), "w:lineRule": "exact" }),
    ]),
  );

/** Height of the line between two tables, in points. */
const BETWEEN = 8;
/** The line between two tables that would touch. */
export const lineBetween = (): XmlElement => emptyLine(BETWEEN);
export const isLineBetween = (paragraph: XmlElement): boolean => {
  const [properties, ...others] = childElements(paragraph);
  const [spacing, ...more] = childElements(properties);
  const { "w:line": height, "w:lineRule": rule } = spacing?.attributes ?? {};
  return others.length + more.length === 0 && rule === "exact" && height === String(twips(BETWEEN));
};

/** The properties of a paragraph; null when it has none of its own. */
export function paragraphProperties(look: ParagraphLook, theme: Theme): XmlElement | null {
  const { before, after, line, left, right, hanging, numbering, tabs } = look;
  const optional = (points: number | undefined): number | null =>
    points === undefined ? null : twips(points);
  /** An element that says nothing is left out. */
  const said = (element: XmlElement): XmlElement | null =>
    Object.keys(element.attributes).length > 0 ? element : null;
  const properties = x("w:pPr", null, [
    valued("w:pStyle", look.style),
    toggle("w:keepNext", look.keepNext),
    toggle("w:keepLines", look.keepLines),
    toggle("w:pageBreakBefore", look.newPage),
    numbering
      ? x("w:numPr", null, [
          x("w:ilvl", { "w:val": numbering.level }),
          x("w:numId", { "w:val": numbering.id }),
        ])
      : null,
    look.borders ? bordersElement("w:pBdr", look.borders, theme) : null,
    look.fill ? shading(theme, look.fill) : null,
    tabs
      ? x(
          "w:tabs",
          null,
          tabs.map(({ at, kind, dots }) =>
            x("w:tab", { "w:val": kind, "w:leader": dots ? "dot" : null, "w:pos": twips(at) }),
          ),
        )
      : null,
    said(
      x("w:spacing", {
        "w:before": optional(before),
        "w:after": optional(after),
        "w:line": line === undefined ? null : Math.round(line * 240),
        "w:lineRule": line === undefined ? null : "auto",
      }),
    ),
    said(
      x("w:ind", { "w:left": optional(left), "w:right": optional(right), "w:hanging": optional(hanging) }),
    ),
    toggle("w:contextualSpacing", look.tight),
    valued("w:jc", look.align),
    valued("w:outlineLvl", look.outline),
  ]);
  return properties.children.length > 0 ? properties : null;
}
