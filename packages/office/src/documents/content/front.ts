// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/front.ts — how a document opens: its title above the text, or a cover page in the colour of the design. */
import { x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inlineRuns, withoutMarks } from "../../text/inline";
import type { Run } from "../../text/inline";
import { fitSize, textHeight } from "../../text/measure";
import type { Page } from "../document";
import { emptyLine, measure, twips } from "../design/look";
import type { ParagraphLook } from "../design/look";
import { cellElement, fixedTable } from "./table";
import type { TextWriter } from "./text";

interface Front {
  title: string;
  subtitle: string;
  author: string;
  date: string;
}

/** Title, subtitle, author and date above the first text. */
export function titleBlock({ title, subtitle, author, date }: Front, writer: TextWriter): XmlElement[] {
  const { styles, isOurs } = writer.words.document;
  const line = (role: string, text: string, look: ParagraphLook = {}): XmlElement[] =>
    text ? [writer.paragraph(inlineRuns(text), { style: styles.id(role), ...look })] : [];
  const [first] = line("Title", title);
  // What is under a title in the middle of the page is there too.
  const isCentered = first !== undefined && styles.alignOf(first) === "center";
  const below: ParagraphLook = isCentered ? { align: "center" } : {};
  return [
    ...(first ? [first] : []),
    ...line("Subtitle", subtitle, below),
    // What follows is set apart by our rule, or by this space.
    ...line("Byline", [author, date].filter(Boolean).join(" · "), isOurs ? {} : { ...below, after: 14 }),
    // A template has its own way to close a title.
    ...(isOurs && title ? [writer.paragraph([], { style: styles.id("TitleRule") })] : []),
  ];
}

/** Width of the strip of accent at the right of a cover. */
const STRIP = 45;

/** A page of its own: the title at the foot of a block of colour that goes to the edges of the paper, the author and the date below. */
export function coverPage(
  { title, subtitle, author, date }: Front,
  writer: TextWriter,
  page: Page,
): XmlElement[] {
  const { document } = writer.words;
  const { theme, styles } = document;
  const main = page.width - STRIP;
  const top = page.height * 0.53;
  const room = main - page.left - STRIP;
  const size = fitSize([36, 34, 32, 30, 28, 26, 24, 22], top * 0.6, (s) =>
    textHeight(withoutMarks(title), room, { size: s, bold: true, font: theme.headingFont }, 1.05),
  );
  const line = (role: string, runs: readonly Run[], look = {}): XmlElement =>
    writer.paragraph(runs, { style: styles.id(role) }, look);
  const row = (height: number, rule: string, cells: XmlElement[]): XmlElement =>
    x(
      "w:tr",
      null,
      x("w:trPr", null, x("w:cantSplit"), x("w:trHeight", { "w:val": twips(height), "w:hRule": rule })),
      cells,
    );
  const block = row(top, "exact", [
    cellElement(
      document,
      { width: main, fill: theme.accentDeep, margins: [0, page.left, 45, STRIP], anchor: "bottom" },
      [
        line("CoverTitle", inlineRuns(title), { size }),
        ...(subtitle ? [line("CoverSubtitle", inlineRuns(subtitle))] : []),
      ],
    ),
    cellElement(document, { width: STRIP, fill: theme.accent }, [emptyLine(1)]),
  ]);
  const names = [author, date].filter(Boolean);
  const info = row(60, "atLeast", [
    cellElement(
      document,
      { width: main, margins: [26, page.left, 0, STRIP] },
      names.length > 0
        ? names.map((text, i) =>
            line("CoverInfo", inlineRuns(text), i === 0 && names.length > 1 ? { bold: true } : {}),
          )
        : [emptyLine(1)],
    ),
    cellElement(document, { width: STRIP }, [emptyLine(1)]),
  ]);
  // At 1, for 0 means "not placed" to Word.
  const place = x("w:tblpPr", {
    "w:leftFromText": 0,
    "w:rightFromText": 0,
    "w:vertAnchor": "page",
    "w:horzAnchor": "page",
    "w:tblpX": 1,
    "w:tblpY": 1,
  });
  const about = [place, measure("w:tblW", page.width)];
  return [fixedTable(about, [main, STRIP], [block, info]), emptyLine(1)];
}
