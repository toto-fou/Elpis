// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/write-draft.ts — a new sheet written as its part, row by row so that a large one stays light: widths, heights, table, view, page. */
import { SHEET_NAMESPACE, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { textWidth, wrapText } from "../../text/measure";
import { cellText, encoded, rowText, sheetBytes } from "../cells/row-text";
import { BUTTON, displayed, PIXELS, pixelsOf, SAMPLE, widthFor } from "../cells/widths";
import { areaText, cellName, sheetText } from "../formulas/address";
import type { Calculator } from "../formulas/calculator";
import { Formula } from "../formulas/formula";
import { dataRows } from "../formulas/table";
import { SHEET_TYPE, TABLE_TYPE } from "../workbook";
import type { Workbook } from "../workbook";
import type { Setting } from "./compose";
import type { Draft, DraftTable } from "./draft";
import { CHART_WIDTH } from "./drawing";

const SIZE = 11;
const ROW_HEIGHT = 18;
/** Room of a page on its side, in points. */
const PAGE = { width: 770, height: 500 };
/** Characters over which a sheet is printed on its side. */
const PORTRAIT_MOST = 95;

/** The narrowest width that holds a header on two lines, in points. */
function halved(text: string): number {
  const face = { size: SIZE, bold: true };
  const words = text.split(" ");
  return words.reduce(
    (least, _, i) =>
      Math.min(
        least,
        Math.max(textWidth(words.slice(0, i).join(" "), face), textWidth(words.slice(i).join(" "), face)),
      ),
    textWidth(text, face),
  );
}

/** Widths of the columns, in characters, for what their cells display. */
function fitColumns(draft: Draft, calculator: Calculator): number[] {
  const needs: number[] = [];
  const headers = new Map<number, { text: string; room: number }>();
  for (let row = 1; row <= Math.min(draft.rows, SAMPLE); row++)
    for (let column = 1; column <= draft.columns; column++) {
      const [content, look] = [draft.at(row, column), draft.look(row, column)];
      if (look === undefined || content === null || draft.isFree(row, column)) continue;
      const room = (look.indent ?? 0) * 7;
      if (row === draft.table?.area.top) {
        const button = draft.table.filter && look.align !== "right" ? BUTTON : 0;
        headers.set(column, { text: String(content), room: room + button });
        continue;
      }
      const face = { size: look.size ?? SIZE, bold: look.bold ?? false };
      const texts = displayed(draft.value(row, column, calculator), look.code ?? "").split("\n");
      needs[column] = Math.max(needs[column] ?? 0, room + Math.max(...texts.map((t) => textWidth(t, face))));
    }
  return Array.from({ length: Math.max(1, draft.columns) }, (_, i) => {
    const header = headers.get(i + 1);
    const content = Math.min(needs[i + 1] ?? 0, 260);
    const whole = header ? textWidth(header.text, { size: SIZE, bold: true }) + header.room : 0;
    // A header much longer than its column takes two lines.
    const title = header && whole > Math.max(content * 1.25, 80) ? halved(header.text) + header.room : whole;
    return widthFor(Math.max(content, title), draft.widths.get(i + 1));
  });
}

/** Height of a row whose texts wrap, in points; null when one line is enough. */
function heightOf(draft: Draft, row: number, widths: readonly number[]): number | null {
  let most = 1;
  for (const [i, width] of widths.entries()) {
    const look = draft.look(row, i + 1);
    const content = look?.wrap ? draft.at(row, i + 1) : null;
    if (typeof content !== "string") continue;
    const room = (pixelsOf(width) - 9) / PIXELS - (look?.indent ?? 0) * 7;
    const lines = wrapText(content, room, { size: look?.size ?? SIZE, bold: look?.bold ?? false });
    most = Math.max(most, lines.length);
  }
  return most > 1 ? Math.min(400, most * 14.6 + 6) : null;
}

/** Scale at which a page holds, up to its first end, the table and the charts beside it. */
function scaleOf({ breaks }: Draft, widths: readonly number[], heightAt: (row: number) => number): number {
  const across = widths.reduce((sum, w) => sum + pixelsOf(w), 64 + CHART_WIDTH) * 0.75;
  let down = 0;
  for (let row = 1; row <= (breaks[0] ?? 0); row++) down += heightAt(row);
  const scale = Math.min(1, PAGE.width / across, PAGE.height / down);
  return Math.max(10, Math.floor(scale * 100));
}

/** The part of a table, linked to its sheet. */
function tablePart(book: Workbook, sheetPart: string, table: DraftTable): string {
  const part = book.file.free("xl/tables/table{n}.xml");
  const id = Number(/(\d+)\.xml$/u.exec(part)?.[1]);
  const { area, totals, name } = table;
  const bottom = dataRows(table).last;
  const columns = table.fields.map((field, i) => {
    const { total } = field;
    const label = total && "label" in total ? total.label : null;
    const computed = total && "function" in total ? total : null;
    return x(
      "tableColumn",
      { id: i + 1, name: field.name, totalsRowLabel: label, totalsRowFunction: computed?.function ?? null },
      [
        field.formula ? x("calculatedColumnFormula", null, field.formula.slice(1)) : null,
        computed?.function === "custom" ? x("totalsRowFormula", null, computed.formula.slice(1)) : null,
      ],
    );
  });
  book.file.set(
    part,
    x(
      "table",
      {
        xmlns: SHEET_NAMESPACE,
        id,
        name,
        displayName: name,
        ref: areaText(area),
        totalsRowCount: totals ? 1 : null,
        totalsRowShown: totals ? null : 0,
      },
      [
        table.filter ? x("autoFilter", { ref: areaText({ ...area, bottom }) }) : null,
        x("tableColumns", { count: columns.length }, columns),
        x("tableStyleInfo", {
          showFirstColumn: 0,
          showLastColumn: 0,
          showRowStripes: 0,
          showColumnStripes: 0,
        }),
      ],
    ),
    TABLE_TYPE,
  );
  return book.file.relate(sheetPart, "table", part);
}

/** The view of a sheet: its header stays in sight, and its first column when there are many. */
function viewOf({ table, columns }: Draft, isFirst: boolean): XmlElement {
  const rows = table && table.area.top <= 9 ? table.area.top : 0;
  const side = rows > 0 && columns > 10 ? 1 : 0;
  const corner = cellName(rows + 1, side + 1);
  const selection = (pane: string): XmlElement => x("selection", { pane, activeCell: corner, sqref: corner });
  const pane = {
    xSplit: side || null,
    ySplit: rows,
    topLeftCell: corner,
    activePane: side ? "bottomRight" : "bottomLeft",
    state: "frozen",
  };
  return x("sheetViews", null, [
    x("sheetView", { showGridLines: 0, tabSelected: isFirst ? 1 : null, workbookViewId: 0 }, [
      rows > 0
        ? [
            x("pane", pane),
            side
              ? [selection("topRight"), selection("bottomLeft"), selection("bottomRight")]
              : selection("bottomLeft"),
          ]
        : null,
    ]),
  ]);
}

/** Writes the draft as the sheet `part` of the workbook; `drawing` is the relationship of its charts. Returns the width of each column, in pixels. */
export function writeDraft(
  draft: Draft,
  part: string,
  drawing: string | null,
  { book, theme }: Setting,
  calculator: Calculator,
): number[] {
  const widths = fitColumns(draft, calculator);
  const heightAt = (row: number): number | null => draft.heights.get(row) ?? heightOf(draft, row, widths);
  function* written(): Generator<string> {
    for (let row = 1; row <= draft.rows; row++) {
      let cells = "";
      for (let column = 1; column <= draft.columns; column++) {
        const look = draft.look(row, column);
        if (look === undefined) continue;
        const content = draft.at(row, column);
        const formula = content instanceof Formula ? content : null;
        const value = content instanceof Formula ? calculator.stored(draft.name, row, column) : content;
        const [type, text] = encoded(value, book.texts, formula !== null);
        cells += cellText(row, column, book.styles.index(look), type, text, formula);
      }
      const height = heightAt(row);
      if (cells || height)
        yield rowText(
          row,
          `${height ? ` ht="${height}"` : ""}${draft.heights.has(row) ? ' customHeight="1"' : ""}`,
          cells,
        );
    }
  }
  const { table, breaks } = draft;
  const tableLink = table ? tablePart(book, part, table) : null;
  const wide = widths.reduce((sum, w) => sum + w, 0) > PORTRAIT_MOST;
  const foot = `&8&K${theme.muted}`;
  const root = x("worksheet", { xmlns: SHEET_NAMESPACE }, [
    x("sheetPr", null, x("pageSetUpPr", { fitToPage: breaks.length > 0 ? 0 : 1 })),
    x("dimension", { ref: `A1:${cellName(Math.max(1, draft.rows), Math.max(1, draft.columns))}` }),
    viewOf(draft, book.sheets[0]?.part === part),
    x("sheetFormatPr", { defaultRowHeight: ROW_HEIGHT, customHeight: 1 }),
    x(
      "cols",
      null,
      widths.map((width, i) => x("col", { min: i + 1, max: i + 1, width, customWidth: 1 })),
    ),
    x("sheetData"),
    draft.conditions,
    draft.validations.length > 0
      ? x("dataValidations", { count: draft.validations.length }, draft.validations)
      : null,
    x("printOptions", { horizontalCentered: 1 }),
    x("pageMargins", { left: 0.5, right: 0.5, top: 0.6, bottom: 0.7, header: 0.3, footer: 0.3 }),
    x("pageSetup", {
      paperSize: 9,
      orientation: draft.landscape || wide ? "landscape" : "portrait",
      ...(breaks.length > 0
        ? { scale: scaleOf(draft, widths, (row) => heightAt(row) ?? ROW_HEIGHT) }
        : { fitToHeight: draft.onePage ? 1 : 0 }),
    }),
    x("headerFooter", null, x("oddFooter", null, `&L${foot}&A&R${foot}&P / &N`)),
    breaks.length > 0
      ? x(
          "rowBreaks",
          { count: breaks.length, manualBreakCount: breaks.length },
          breaks.map((id) => x("brk", { id, max: 16_383, man: 1 })),
        )
      : null,
    drawing ? x("drawing", { "r:id": drawing }) : null,
    tableLink ? x("tableParts", { count: 1 }, x("tablePart", { "r:id": tableLink })) : null,
  ]);
  book.file.set(part, sheetBytes(root, written()), SHEET_TYPE);
  if (table && draft.rows > 40)
    book.addName(
      "_xlnm.Print_Titles",
      `${sheetText(draft.name)}!$${table.area.top}:$${table.area.top}`,
      part,
    );
  return widths.map(pixelsOf);
}
