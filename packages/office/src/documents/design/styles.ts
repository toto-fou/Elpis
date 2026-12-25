// SPDX-License-Identifier: MIT
/** packages/office/src/documents/design/styles.ts — the design of our documents as Word styles: every paragraph, table and word gets its look from one of them, so that a change of style changes the document. */
import { shade } from "../../design/color";
import type { Hex } from "../../design/color";
import type { Theme } from "../../design/theme";
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import {
  bordersElement,
  marginsElement,
  measure,
  paragraphProperties,
  shading,
  textProperties,
} from "./look";
import type { ParagraphLook, TextLook } from "./look";

/** Text size of a new document, in points. */
export const BODY_SIZE = 10.5;
export const TABLE_STYLE = "ElpisTable";
/** Space inside the cells of a table, in points: above and below, then on each side. */
export const CELL_PADDING = [3, 5.4] as const;

export interface Definition {
  /** Name Word knows the style by; those of its own styles are in lower case and in English, whatever its language. */
  name: string;
  type?: "character" | "table";
  based?: string;
  next?: string;
  paragraph?: ParagraphLook;
  text?: TextLook;
  table?: readonly XmlElement[];
  /** Place in the list of styles, and whether the gallery shows it. */
  priority: number;
  shown?: boolean;
}

/** The colour of each callout: that of its title and of the line beside it. */
const CALLOUT_COLORS = {
  note: "accentInk",
  tip: "positive",
  important: "accentInk",
  warning: "warning",
  caution: "negative",
} as const;
export type CalloutKind = keyof typeof CALLOUT_COLORS;
export const calloutColor = (kind: CalloutKind, theme: Theme): Hex => theme[CALLOUT_COLORS[kind]];
export const calloutStyle = (kind: CalloutKind): string =>
  `Callout${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;
const CALLOUTS = Object.keys(CALLOUT_COLORS) as CalloutKind[];

/** Levels of a list that have a style of their own. */
export const LIST_LEVELS = [0, 1, 2];
/** The style of the points of a list, or of what goes on under one: the deepest is that of all below. */
export const listStyle = (kind: "Bullet" | "Number" | "Continue", level: number): string =>
  `List${kind}${level > 0 ? Math.min(level + 1, LIST_LEVELS.length) : ""}`;

/** How far each level of a list goes to the right, in points: a number of two digits holds before its text. */
export const LIST_STEP = 17;

/** Look of the paragraphs a design needs, by the identifier we give them. */
export interface Setting {
  theme: Theme;
  /** Size of the running text. */
  size: number;
  /** Width of the text, where the page numbers of the contents end. */
  width: number;
  /** The fonts are those of the theme part of the file; false in a file that names its own. */
  isOurs: boolean;
}

/** A size of our design in a document whose running text is `size` points, to the half point. */
export const scaledTo = (size: number, points: number): number =>
  Math.round((points * size * 2) / BODY_SIZE) / 2;
/** Size of the text of a table. */
export const TABLE_SIZE = 9.5;

/** A style of paragraph, built on that of the running text. */
const built = (
  name: string,
  priority: number,
  paragraph: ParagraphLook,
  text?: TextLook,
  more?: Partial<Definition>,
): Definition => ({ name, based: "Normal", priority, paragraph, text, ...more });
/** What is written after a paragraph of the style is running text. */
const ALONE = { next: "Normal" };
const SHOWN = { shown: true };

/** The styles of our design, by identifier. */
export function definitions({ theme, size, width, isOurs }: Setting): Readonly<Record<string, Definition>> {
  const scaled = (points: number): number => scaledTo(size, points);
  const major: TextLook = { font: isOurs ? "major" : { name: theme.headingFont } };
  const mono: TextLook = { font: { name: theme.monoFont } };
  const heading = (
    level: number,
    points: number,
    before: number,
    after: number,
    look: TextLook,
  ): Definition =>
    built(
      `heading ${level}`,
      9,
      { keepNext: true, keepLines: true, before, after, line: 1.08, outline: level - 1 },
      { ...major, bold: true, size: scaled(points), ...look },
      { ...ALONE, ...SHOWN },
    );
  /** The styles of the first levels of a list, by the name Word gives to each. */
  const listed = (
    kind: "Bullet" | "Number" | "Continue",
    priority: number,
    look: (level: number) => ParagraphLook,
  ): [string, Definition][] =>
    LIST_LEVELS.map((level) => [
      listStyle(kind, level),
      built(`List ${kind}${level > 0 ? ` ${level + 1}` : ""}`, priority, look(level), undefined, {
        shown: level === 0 && kind !== "Continue",
      }),
    ]);
  const entry = (level: number, look: ParagraphLook, text: TextLook): Definition =>
    built(
      `toc ${level}`,
      39,
      { ...look, tabs: [{ at: width, kind: "right", dots: true }], right: 24 },
      text,
      ALONE,
    );
  const cover = (name: string, points: number, color: Hex, look: TextLook, after: number): Definition =>
    built(name, 40, { before: 0, after, line: 1.05 }, { ...look, size: points, color });
  const edge = { color: theme.surface, width: 0.5, space: 6 };
  return {
    Normal: { name: "Normal", priority: 0, shown: true },
    Title: built(
      "Title",
      10,
      { keepNext: true, before: 0, after: 4, line: 1.05 },
      { ...major, bold: true, size: scaled(26), color: theme.accentDeep },
      { next: "Subtitle", ...SHOWN },
    ),
    Subtitle: built(
      "Subtitle",
      11,
      { keepNext: true, after: 4 },
      { size: scaled(13.5), color: theme.inkSoft },
      { ...ALONE, ...SHOWN },
    ),
    Byline: built("Byline", 12, { after: 0 }, { size: scaled(10), color: theme.muted }, ALONE),
    TitleRule: built(
      "Title Rule",
      12,
      { borders: { bottom: { color: theme.accent, width: 1.5 } }, after: 18, line: 0.5 },
      { size: 6 },
      ALONE,
    ),
    Heading1: heading(1, 19, 22, 7, { color: theme.accentDeep }),
    Heading2: heading(2, 14.5, 16, 5, { color: theme.accentInk }),
    Heading3: heading(3, 12, 12, 3, { color: theme.ink }),
    Heading4: heading(4, 10.5, 10, 2, { color: theme.accentInk }),
    Heading5: heading(5, 10.5, 9, 2, { color: theme.inkSoft }),
    Heading6: heading(6, 10.5, 9, 2, { color: theme.inkSoft, bold: false, italic: true }),
    ...Object.fromEntries([
      ...listed("Bullet", 10, () => ({ after: 3 })),
      ...listed("Number", 10, () => ({ after: 3 })),
      ...listed("Continue", 11, (level) => ({ left: (level + 1) * LIST_STEP, after: 5 })),
    ]),
    Quote: built(
      "Quote",
      29,
      {
        borders: { left: { color: theme.quiet, width: 2.25, space: 10 } },
        left: 14,
        right: 14,
        before: 8,
        after: 12,
        tight: true,
      },
      { italic: true, color: theme.inkSoft },
      { ...ALONE, ...SHOWN },
    ),
    Code: built(
      "Code",
      31,
      {
        borders: { top: edge, left: edge, bottom: edge, right: edge },
        fill: theme.surface,
        left: 7,
        right: 7,
        before: 8,
        after: 14,
        line: 1.08,
      },
      { ...mono, size: scaled(8.5) },
      { ...ALONE, ...SHOWN },
    ),
    InlineCode: {
      name: "Inline Code",
      type: "character",
      priority: 31,
      text: { ...mono, size: scaled(9.5), fill: theme.surface },
    },
    Figure: built("Figure", 34, { before: 2, after: 12, line: 1 }, undefined, ALONE),
    Caption: built(
      "caption",
      35,
      { keepNext: true, keepLines: true, before: 10, after: 5, line: 1.05 },
      { bold: true, size: scaled(9.5), color: theme.accentInk },
      { ...ALONE, ...SHOWN },
    ),
    TableText: built(
      "Table Text",
      36,
      { before: 0, after: 0, line: 1.05 },
      { size: scaled(TABLE_SIZE) },
      SHOWN,
    ),
    Source: built(
      "Source Note",
      36,
      { before: 4, after: 12, line: 1.05 },
      { size: scaled(8.5), color: theme.muted },
      ALONE,
    ),
    CalloutText: built("Callout Text", 30, { before: 0, after: 3 }, undefined, SHOWN),
    ...Object.fromEntries(
      CALLOUTS.map((kind) => [
        calloutStyle(kind),
        {
          name: calloutStyle(kind).replace("Callout", "Callout "),
          type: "table",
          based: "TableNormal",
          priority: 41,
          shown: true,
          table: boxLook(theme, kind),
        } satisfies Definition,
      ]),
    ),
    TOCHeading: built(
      "TOC Heading",
      39,
      { keepNext: true, before: 14, after: 8, line: 1.08 },
      { ...major, bold: true, size: scaled(19), color: theme.accentDeep },
      ALONE,
    ),
    TOC1: entry(1, { before: 7, after: 2 }, { bold: true }),
    TOC2: entry(2, { left: 12, after: 1 }, {}),
    TOC3: entry(3, { left: 24, after: 1 }, { color: theme.inkSoft }),
    Header: built("header", 99, { after: 0, line: 1 }, { size: 8.5, color: theme.muted }),
    Footer: built("footer", 99, { after: 0, line: 1 }, { size: 8.5, color: theme.muted }),
    FootnoteText: built("footnote text", 99, { after: 2, line: 1 }, { size: 8.5, color: theme.inkSoft }),
    FootnoteReference: {
      name: "footnote reference",
      type: "character",
      priority: 99,
      text: { raised: "super" },
    },
    Hyperlink: {
      name: "Hyperlink",
      type: "character",
      priority: 99,
      text: { color: theme.accentInk, underline: true },
    },
    CoverTitle: cover("Cover Title", 34, "FFFFFF", { ...major, bold: true }, 8),
    CoverSubtitle: cover("Cover Subtitle", 15, theme.accentSoft, {}, 0),
    CoverInfo: cover("Cover Info", 11, theme.ink, {}, 2),
    [TABLE_STYLE]: {
      name: "Elpis Table",
      type: "table",
      based: "TableNormal",
      priority: 40,
      shown: true,
      table: tableLook(theme),
    },
  };
}

const usual = (name: string): boolean =>
  !/^(?:Byline|Title Rule|Code|Inline Code|Figure|Table Text|Source Note|Callout .*|Cover .*|Elpis Table)$/u.test(
    name,
  );

/** A definition as Word stores it; `idOf` gives the identifiers the styles it builds on have in the file. */
export function styleElement(
  id: string,
  { name, type, based, next, paragraph, text, table, priority, shown }: Definition,
  theme: Theme,
  idOf: (id: string) => string,
): XmlElement {
  return x(
    "w:style",
    {
      "w:type": type ?? "paragraph",
      "w:default": id === "Normal" ? 1 : null,
      "w:customStyle": usual(name) ? null : 1,
      "w:styleId": id,
    },
    [
      x("w:name", { "w:val": name }),
      based ? x("w:basedOn", { "w:val": idOf(based) }) : null,
      next ? x("w:next", { "w:val": idOf(next) }) : null,
      x("w:uiPriority", { "w:val": priority }),
      shown ? x("w:qFormat") : null,
      table ?? null,
      paragraph ? paragraphProperties(paragraph, theme) : null,
      text ? textProperties(text, theme) : null,
    ],
  );
}

const cellMargins = (top: number, sides: number, bottom = top): XmlElement =>
  marginsElement("w:tblCellMar", [top, sides, bottom, sides]);

/** Space at the sides of the text of a callout, and what the line beside it takes. */
export const CALLOUT_SIDES = 9 * 2 + 3;

/** A callout: a box of a pale colour, and a line of the full one beside it. */
function boxLook(theme: Theme, kind: CalloutKind): XmlElement[] {
  const color = calloutColor(kind, theme);
  const fills: Partial<Record<CalloutKind, Hex>> = {
    note: theme.accentFaint,
    important: theme.accentSoft,
    warning: shade(color, 0.11, 0.89),
  };
  return [
    x("w:pPr", null, x("w:spacing", { "w:before": 0, "w:after": 0 })),
    x("w:tblPr", null, [
      bordersElement("w:tblBorders", { left: { color, width: 3 } }, theme),
      cellMargins(6, 9, 3),
    ]),
    x("w:tcPr", null, shading(theme, fills[kind] ?? shade(color, 0.09, 0.91))),
  ];
}

/** Our tables: a header in the accent, thin lines between the rows, a total that stands out. */
function tableLook(theme: Theme): XmlElement[] {
  const row = (type: string, text: TextLook, cell: XmlElement[]): XmlElement =>
    x("w:tblStylePr", { "w:type": type }, textProperties(text, theme), x("w:tcPr", null, cell));
  const strong = { color: theme.accentDeep, width: 1 };
  return [
    x("w:pPr", null, x("w:spacing", { "w:before": 0, "w:after": 0 })),
    x("w:tblPr", null, [
      bordersElement(
        "w:tblBorders",
        { bottom: { color: theme.quiet, width: 0.75 }, insideH: { color: theme.rule, width: 0.5 } },
        theme,
      ),
      cellMargins(...CELL_PADDING),
    ]),
    x("w:tcPr", null, x("w:vAlign", { "w:val": "center" })),
    row("firstRow", { bold: true, color: "FFFFFF" }, [shading(theme, theme.accentDeep)]),
    row("lastRow", { bold: true }, [
      bordersElement("w:tcBorders", { top: strong, bottom: strong }, theme),
      shading(theme, theme.accentFaint),
    ]),
  ];
}

/** The style of a table that asks for none, on which ours is built. */
export const plainTable = (): XmlElement =>
  x("w:style", { "w:type": "table", "w:default": 1, "w:styleId": "TableNormal" }, [
    x("w:name", { "w:val": "Normal Table" }),
    x("w:uiPriority", { "w:val": 99 }),
    x("w:semiHidden"),
    x("w:unhideWhenUsed"),
    x("w:tblPr", null, measure("w:tblInd", 0), cellMargins(0, CELL_PADDING[1])),
  ]);

/** What every text of a new document starts from. */
export const documentDefaults = (theme: Theme, size: number, language: string): XmlElement =>
  x("w:docDefaults", null, [
    x("w:rPrDefault", null, textProperties({ font: "minor", size, color: theme.ink, language }, theme)),
    x("w:pPrDefault", null, paragraphProperties({ after: 7, line: 1.15 }, theme)),
  ]);
