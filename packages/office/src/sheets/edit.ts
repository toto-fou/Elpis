// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/edit.ts — changes to an existing workbook, one operation after another; what no operation names stays as it was, then all is computed again. */
import { onPaper, readTheme } from "../design/theme";
import { paletteOf } from "../design/theme-part";
import type { Context } from "../input/context";
import { OfficeError } from "../input/error";
import type { Fields, Notes } from "../input/fields";
import { runOperations } from "../input/operations";
import type { Operations } from "../input/operations";
import { readProperties, writeProperties } from "../ooxml/properties";
import { chooseLanguage } from "../text/language";
import { momentSerial } from "../text/number";
import { refreshCharts } from "./content/chart-cache";
import { cellOperations } from "./operations/cells";
import { Editor } from "./operations/editor";
import { rowOperations } from "./operations/rows";
import { sheetOperations } from "./operations/sheets";
import { textOperations } from "./operations/text";
import { writesMonthFirst } from "./formulas/number-code";
import { describeSheet } from "./read";
import { warnOfCuts, Workbook } from "./workbook";

const OPERATIONS: Operations<Editor> = {
  ...textOperations,
  ...cellOperations,
  ...rowOperations,
  ...sheetOperations,
};
const EXAMPLE = {
  path: "reports/sales.xlsx",
  ops: [
    { op: "set", sheet: "Sales", cell: "B4", value: 1250 },
    { op: "append", sheet: "Sales", rows: [{ Month: "Apr", Revenue: 1400 }] },
  ],
};

/** Applies operations to a workbook. */
export async function editWorkbook(
  bytes: Uint8Array,
  { ops }: Fields,
  context: Context,
  notes: Notes,
): Promise<{ bytes: Uint8Array; answer: Fields }> {
  const book = Workbook.open(bytes);
  if (book.isFrom1904)
    throw new OfficeError("the workbook counts its days from 1904, changes would shift its dates", {
      code: "wrong_format",
      fix: "in Excel: File > Options > Advanced, untick 'Use 1904 date system', check the dates, save",
    });
  if (context.plain) book.file.makePlain();
  const { title = "", language: stored = "" } = readProperties(book.file);
  const names = book.sheets.map((s) => s.name);
  const said = chooseLanguage(stored, notes, title, names, book.sample());
  // The dates already there tell the order of those to come, when they have one.
  const orders = new Set([...book.styles.ownCodes].map(writesMonthFirst));
  const isDayFirst = orders.has(false) && !orders.has(true);
  const language = said === "en-US" && isDayFirst ? "en-GB" : said;
  const own = book.themeRoot;
  const theme = onPaper(readTheme("", notes, own ? paletteOf(own) : undefined));
  const editor = new Editor(book, theme, language, notes, context);
  const before = (): void => {
    editor.forget();
  };
  const done = await runOperations(ops, OPERATIONS, editor, { notes, example: EXAMPLE, before });
  const report = book.recalculate(momentSerial(context.now));
  refreshCharts(book);
  warnOfCuts(book, notes);
  writeProperties(book.file, {}, context.now);
  const sheets = book.sheets.filter((s) => editor.touched.has(s.part)).map((s) => describeSheet(book, s));
  return { bytes: await book.save(), answer: { done, sheets, ...report } };
}
