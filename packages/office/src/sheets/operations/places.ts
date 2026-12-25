// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/operations/places.ts — where in a workbook an operation says to act: a sheet or a table, cells by their names, rows and columns by their numbers, their headers or what they hold. */
import { fold, plainText, spread, wholeNumber } from "../../input/fields";
import type { Aliases } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { readTruth } from "../../text/quantity";
import { placeOf } from "../cells/region";
import type { Place, Region } from "../cells/region";
import { listOf, mapOf } from "../content/plan";
import { areaOf, columnNumber, readReference } from "../formulas/address";
import type { Area } from "../formulas/address";
import { readLimit, writeShare } from "../formulas/number-code";
import { columnNamed, findColumn, dataRows } from "../formulas/table";
import { compare } from "../formulas/values";
import type { SheetEntry } from "../workbook";
import type { Editor } from "./editor";

export const SHEET = { sheet: ["feuille", "onglet", "tab", "table", "sheet_name", "in"] } satisfies Aliases;

/** A sheet that has data under a row of titles. */
export interface Data extends Place {
  region: Region;
}

/** The sheet an operation changes. */
export function sheetOf(editor: Editor, asked: Asked<"sheet">): Place {
  const place = placeOf(editor.book, asked.fields["sheet"]);
  if (place.region?.isBare)
    throw asked.refuse(`table ${place.region.name} has its header row switched off`, {
      code: "bad_table",
      fix: "switch it on in Excel (Table Design, Header Row), or change its cells one by one with 'set' and cell",
    });
  editor.open(place.entry);
  return place;
}

/** The same place, for an operation that needs its data. */
export function withData({ region, ...place }: Place, asked: Asked<never>): Data {
  if (region) return { ...place, region };
  throw asked.refuse("no data under a row of titles in this sheet", {
    code: "bad_table",
    fix: "name a sheet or a table that has a header row",
  });
}

/** The data an operation changes. */
export const dataOf = (editor: Editor, asked: Asked<"sheet">): Data =>
  withData(sheetOf(editor, asked), asked);

/** Cells given as "B4", "B4:D10" or "Sales!B4", with their sheet. */
export function cellsAt(
  { book }: Editor,
  text: string,
  asked: Asked<"sheet">,
): { entry: SheetEntry; area: Area } {
  const reference = readReference(text);
  if (reference === null) throw asked.refuse(`'${text}' is not a cell`, { fix: 'cell = "B4" or "B4:D10"' });
  return { entry: placeOf(book, reference.sheet ?? asked.fields["sheet"]).entry, area: areaOf(reference) };
}

/** A column of a block, by its header. */
export const columnOf = ({ notes }: Editor, { area, columns }: Region, name: string, where: string): number =>
  area.left + columns.indexOf(findColumn(name, columns, where, notes));

/** Columns by their headers, their letters or their numbers: "Status", "C", "C:D", ["A", 4]. */
export function columnsIn(
  editor: Editor,
  { region, cells }: Place,
  asked: Asked<never>,
  given: unknown,
): number[] {
  return listOf(given).flatMap((item) => {
    const text = plainText(item).trim();
    const own = region ? columnNamed(text, region.columns) : undefined;
    if (region && own !== undefined) return [region.area.left + region.columns.indexOf(own)];
    const [, from = "", to = from] =
      /^([a-z]{1,3}|\d{1,5})(?:\s*[:-]\s*([a-z]{1,3}|\d{1,5}))?$/iu.exec(text) ?? [];
    const [first = 0, last = 0] = [from, to].map((part) => Number(part) || columnNumber(part));
    // "Qty" is a column of Excel too, far from any data: the header it misses is what is meant.
    if (from && (region === null || last <= cells.columns + 1))
      return Array.from({ length: Math.max(1, last - first + 1) }, (_, i) => first + i);
    if (region) return [columnOf(editor, region, text, asked.where)];
    throw asked.refuse(`'${text}' is not a column`, { fix: 'column = "C"' });
  });
}

/** Rows by their numbers: 5, "5:8", [5, 6]. */
export const rowsIn = (asked: Asked<never>, given: unknown): number[] =>
  spread(given).map((one) => {
    const row = wholeNumber(one);
    if (row !== null && row > 0) return row;
    throw asked.refuse(`'${plainText(one)}' is not a row`, { fix: 'row = 5 or "5:8"' });
  });

/** Rows whose values are those asked: {"Status": "Late", "Amount": ">1000"}. */
function rowsWhere(editor: Editor, { region, cells }: Data, asked: Asked<"where">): number[] {
  const given = asked.fields["where"];
  const { first, last } = dataRows(region);
  const all = cells.rowNumbers(first, last);
  const tests = Object.entries(mapOf(given)).map(([name, wanted]) => {
    const column = columnOf(editor, region, name, asked.where);
    const header = region.columns[column - region.area.left] ?? "";
    if (!editor.isComputed({ region, cells }, [header]))
      throw asked.refuse(`the formulas of '${header}' are computed by Excel only`, {
        fix: "name the rows by their numbers, or by another column",
      });
    const [, sign = "=", rest = ""] = /^\s*(<=|>=|<>|!=|<|>|=)?\s*([\s\S]*)$/u.exec(plainText(wanted)) ?? [];
    const [said, truth] = [fold(rest), readTruth(rest)];
    const isOrder = /^[<>]=?$/u.test(sign);
    const isMet = (row: number, limit: number | null): boolean => {
      const place = cells.shownBy(row, column);
      const [value, shown] = [cells.value(...place), cells.shown(...place)];
      // A number is neither above nor below a text, nor is an empty cell.
      if (isOrder && (value === null || (limit !== null) !== (typeof value === "number"))) return false;
      const order =
        typeof value === "number" && limit !== null
          ? value - limit
          : typeof value === "boolean"
            ? Number(value !== truth)
            : fold(shown) === said
              ? 0
              : compare(plainText(shown), rest);
      const [isLess, isSame, isMore] = [order <= -1e-9, Math.abs(order) < 1e-9, order >= 1e-9];
      if (sign === "<>" || sign === "!=") return !isSame;
      return (
        (sign.includes("<") && isLess) || (sign.includes("=") && isSame) || (sign.includes(">") && isMore)
      );
    };
    const read = (most: number, told: (note: string) => void = () => undefined): number | null =>
      readLimit(rest, cells.codeOf(first, column), editor.language, told, most);
    // Among shares, "1.05" is 105 % or 1.05 %: the cells tell which one they hold, not which one they are above.
    const readings = [read(2), read(1)];
    const [whole = 0, part = 0] =
      readings[0] === readings[1] ? [] : readings.map((one) => all.filter((row) => isMet(row, one)).length);
    if (isOrder && whole !== part) {
      const both = readings.map((one) => writeShare(one ?? 0));
      const written = both.map((one) => JSON.stringify({ ...mapOf(given), [name]: `${sign}${one}` }));
      throw asked.refuse(`'${header}': ${rest} is ${both.join(" or ")}`, {
        fix: `write the %: ${written.join(" or ")}`,
      });
    }
    const isPart = sign === "=" ? part > whole : part < whole;
    const limit = read(isPart ? 1 : 2, (note) => editor.notes.fix(`${asked.where} '${header}': ${note}`));
    return (row: number): boolean => isMet(row, limit);
  });
  if (tests.length === 0)
    throw asked.refuse("'where' names no column", { fix: 'where = {"Column": "value"}' });
  const rows = all.filter((row) => tests.every((test) => test(row)));
  if (rows.length > 0) return rows;
  throw asked.refuse(`no row matches ${JSON.stringify(given)}`, {
    code: "not_found",
    fix: "read the sheet to see its values",
  });
}

/** The rows an operation is about: by their numbers, or by what they hold. */
export const rowsOf = (editor: Editor, place: Place, asked: Asked<"where" | "row">): number[] =>
  asked.has("where") ? rowsWhere(editor, withData(place, asked), asked) : rowsIn(asked, asked.fields["row"]);

/** The cells an operation is about: a range, or what some rows and some columns have in common. */
export function areasOf(
  editor: Editor,
  asked: Asked<"sheet" | "range" | "row" | "column" | "where">,
): Place & { areas: Area[] } {
  if (!asked.has("where", "row", "column")) {
    const { entry, area } = cellsAt(editor, asked.text("range"), asked);
    return { entry, cells: editor.open(entry), region: null, areas: [area] };
  }
  const place = sheetOf(editor, asked);
  const { cells, region } = place;
  const whole = region
    ? { ...region.area, top: region.area.top + 1 }
    : { top: 1, left: 1, bottom: cells.rows, right: cells.columns };
  const rows = asked.has("where", "row") ? rowsOf(editor, place, asked) : null;
  const lines = rows?.map((row) => ({ top: row, bottom: row })) ?? [whole];
  const columns = asked.has("column") ? columnsIn(editor, place, asked, asked.fields["column"]) : null;
  const areas = lines.flatMap(({ top, bottom }) =>
    columns
      ? columns.map((column) => ({ top, bottom, left: column, right: column }))
      : [{ ...whole, top, bottom }],
  );
  return { ...place, areas };
}

/** Where an operation puts something: before the row or the column a field gives, or after one. */
export function insertionIn<Name extends string>(
  asked: Asked<Name | "after">,
  names: readonly Name[],
  read: (given: unknown) => number[],
): number | undefined {
  const name = names.find((n) => asked.has(n));
  if (name !== undefined) return read(asked.fields[name])[0];
  const after = asked.has("after") ? read(asked.fields["after"]).at(-1) : undefined;
  return after === undefined ? undefined : after + 1;
}
