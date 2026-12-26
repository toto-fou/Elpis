// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/create.ts — a new workbook from the sheets asked, whatever form they come in. */
import { onPaper, readTheme } from "../design/theme";
import type { Context } from "../input/context";
import { isFields, plainText, unwrapJson } from "../input/fields";
import type { Fields, Notes } from "../input/fields";
import { writeProperties } from "../ooxml/properties";
import { chooseLanguage } from "../text/language";
import { momentSerial } from "../text/number";
import { addSheets, readSheetRequests, wordsOf } from "./content/add";
import { listOf } from "./content/plan";
import { warnOfCuts, Workbook } from "./workbook";

/** The sheets of a request: a list, or {name: rows}. */
function sheetList(given: unknown): unknown[] {
  const raw = unwrapJson(given);
  const isMap = isFields(raw) && !("data" in raw) && Object.values(raw).every((v) => typeof v === "object");
  return isMap
    ? Object.entries(raw).map(([name, v]) => (isFields(v) ? { name, ...v } : { name, data: v }))
    : listOf(raw);
}

/** Builds the workbook a request describes. */
export async function createWorkbook(
  request: Fields,
  context: Context,
  notes: Notes,
): Promise<{ bytes: Uint8Array; answer: Fields }> {
  const { now } = context;
  const sheets = await readSheetRequests(sheetList(request["sheets"]), context, notes);
  const language = chooseLanguage(request["lang"], notes, request["title"], wordsOf(sheets));
  const theme = onPaper(readTheme(request["theme"], notes));
  const book = Workbook.create(theme);
  const answer = addSheets(sheets, { book, theme, language, notes, now: momentSerial(now), blocks: [] });
  warnOfCuts(book, notes);
  const title = plainText(request["title"]) || (book.sheets[0]?.name ?? "");
  writeProperties(book.file, { title, author: plainText(request["author"]), language }, now);
  return { bytes: await book.save(), answer };
}
