// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/read.ts — what a workbook holds, told briefly: its sheets, a page of rows, the cells that match a text, the formulas. */
import { OfficeError } from "../input/error";
import { flag, isEmpty, plainText, wholeNumber } from "../input/fields";
import type { Fields } from "../input/fields";
import { readProperties } from "../ooxml/properties";
import { child, descendants, textOf } from "../ooxml/xml";
import { momentSerial } from "../text/number";
import { areaText, cellName, columnName } from "./formulas/address";
import { dataRows } from "./formulas/table";
import type { SheetCells } from "./cells/cells";
import type { Formula } from "./formulas/formula";
import { regionOf } from "./cells/region";
import type { Region } from "./cells/region";
import { LEFT_TO_EXCEL } from "./cells/row-text";
import { Workbook } from "./workbook";
import type { SheetEntry } from "./workbook";

const ROWS_SHOWN = 100;
const ROWS_MOST = 500;
const COLUMNS_SHOWN = 60;
const TEXT_SHOWN = 300;
const FOUND_MOST = 50;
const PREVIEW_ROWS = 4;
const FORMULAS_SHOWN = 30;
const FORMULAS_MOST = 200;

type Shown = number | string | boolean | null;
const shorten = (value: Shown): Shown =>
  typeof value === "string" && value.length > TEXT_SHOWN ? `${value.slice(0, TEXT_SHOWN)}…` : value;

/** Values of a row, without the empty ones at its end. */
function rowOf(cells: SheetCells, row: number, columns: number): Shown[] {
  const values = Array.from({ length: columns }, (_, i) => shorten(cells.shown(row, i + 1)));
  return values.slice(0, values.findLastIndex((v) => v !== null && v !== "") + 1);
}

/** A formula as Excel shows it: "[@Sales]" for a cell of the same row, and no storage prefix. */
const shownFormula = (formula: string, own: string | null): string =>
  formula
    .replace(/_xlfn\.ANCHORARRAY\(([^()]*)\)/gu, "$1#")
    .replace(/_xlfn\.|_xlws\.|_xlpm\./gu, "")
    .replace(
      /([\p{L}_][\p{L}\d_.]*)\[\[#This Row\],\[((?:[^[\]']|'.)*)\]\]/gu,
      (_, table: string, column: string) => {
        const inside = /^[\p{L}\d_]+$/u.test(column) ? column : `[${column}]`;
        return `${table === own ? "" : table}[@${inside}]`;
      },
    );

/** Formulas of some rows by block: cells one above the other that share the same one are told once. */
function formulasOf(
  cells: SheetCells,
  rows: readonly number[],
  own: string | null,
  most: number,
): { blocks: Fields; left: number } {
  interface Run {
    top: number;
    bottom: number;
    column: number;
    formula: Formula;
  }
  const open: (Run | undefined)[] = [];
  const blocks: Run[] = [];
  for (const row of rows)
    for (const [column, cell] of cells.row(row).entries()) {
      const formula = cell?.formula;
      if (!formula) continue;
      const above = open[column];
      if (above?.bottom === row - 1 && formula.is(above.formula.copy(row - above.top, 0))) {
        above.bottom = row;
        continue;
      }
      const run = { top: row, bottom: row, column, formula };
      open[column] = run;
      blocks.push(run);
    }
  return {
    blocks: Object.fromEntries(
      blocks
        .slice(0, most)
        .map(({ top, bottom, column, formula }) => [
          areaText({ top, bottom, left: column, right: column }),
          formula === LEFT_TO_EXCEL ? "computed by Excel only" : shorten(shownFormula(formula.text, own)),
        ]),
    ),
    left: Math.max(0, blocks.length - most),
  };
}

/** What every answer tells of a sheet. */
export function describeSheet(book: Workbook, entry: SheetEntry): Fields {
  const cells = book.cells(entry);
  const region = regionOf(book, entry);
  const { length: charts } = book.drawn(entry).charts;
  return {
    sheet: entry.name,
    ...(entry.hidden ? { hidden: true } : {}),
    ...(cells.rows > 0 ? { range: `A1:${cellName(cells.rows, cells.columns)}` } : { empty: true }),
    ...(region ? { data: describeRegion(region, cells) } : {}),
    ...(charts > 0 ? { charts } : {}),
  };
}

function describeRegion(region: Region, cells: SheetCells): Fields {
  const { first, last } = dataRows(region);
  const { area, columns, totals } = region;
  return {
    ...(region.part === null ? {} : { table: region.name }),
    range: areaText(area),
    rows: last - first + 1,
    columns: Object.fromEntries(
      columns.slice(0, COLUMNS_SHOWN).map((c, i) => [columnName(area.left + i), c]),
    ),
    ...(columns.length > COLUMNS_SHOWN ? { more_columns: columns.length - COLUMNS_SHOWN } : {}),
    ...(totals
      ? {
          total: Object.fromEntries(
            columns.flatMap((c, i) => {
              const value = cells.shown(area.bottom, area.left + i);
              return value === null || i >= COLUMNS_SHOWN ? [] : [[c, value]];
            }),
          ),
        }
      : {}),
  };
}

const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Cells whose text holds the one searched, whatever its case and accents. */
function search(book: Workbook, entries: readonly SheetEntry[], wanted: string, now: number): Fields {
  const text = plain(wanted);
  const found: Record<string, Shown> = {};
  let count = 0;
  for (const entry of entries) {
    const cells = book.cells(entry);
    book.complete(now, cells);
    for (const { row, column } of cells.all()) {
      const value = cells.shown(row, column);
      if (value === null || !plain(String(value)).includes(text)) continue;
      count += 1;
      if (count <= FOUND_MOST) found[`${entry.name}!${cellName(row, column)}`] = shorten(value);
    }
  }
  return { found: count, cells: found, ...(count > FOUND_MOST ? { shown: FOUND_MOST } : {}) };
}

/** Reads a workbook: an outline of its sheets, a page of rows of one, or the cells that match `find`. */
export function readWorkbook(bytes: Uint8Array, request: Fields, date: Date): Fields {
  const book = Workbook.open(bytes);
  const now = momentSerial(date);
  const { sheets } = book;
  if (sheets.length === 0)
    throw new OfficeError("the workbook has no sheet of cells", { code: "bad_file", fix: "check the file" });
  const one = !isEmpty(request["sheet"]);
  const wanted = plainText(request["find"]);
  if (wanted) return search(book, one ? [book.sheet(request["sheet"])] : sheets, wanted, now);
  const withFormulas = flag(request["formulas"]);
  if (!one && sheets.length > 1 && isEmpty(request["start"]) && !withFormulas) {
    const { title } = readProperties(book.file);
    let report: Fields = {};
    const outline = sheets.map((entry) => {
      const region = regionOf(book, entry);
      const cells = book.cells(entry);
      const from = region ? dataRows(region).first : 1;
      const rows = cells.rowNumbers(from, region ? dataRows(region).last : Infinity).slice(0, PREVIEW_ROWS);
      report = book.complete(now, cells, [...rows, cells.rows]);
      const shown = rows.map((row) => [row, rowOf(cells, row, Math.min(cells.columns, COLUMNS_SHOWN))]);
      return { ...describeSheet(book, entry), first_rows: Object.fromEntries(shown) as Fields };
    });
    return {
      ...(title ? { title } : {}),
      sheets: outline,
      ...report,
      ...namesOf(book),
      next: "sheet = a name, to read its rows",
    };
  }
  const entry = book.sheet(request["sheet"]);
  const cells = book.cells(entry);
  const start = Math.max(1, wholeNumber(request["start"]) ?? 1);
  const limit = Math.min(ROWS_MOST, Math.max(1, wholeNumber(request["limit"]) ?? ROWS_SHOWN));
  const rows = cells.rowNumbers(start, cells.rows);
  const columns = Math.min(cells.columns, COLUMNS_SHOWN);
  const next = rows[limit];
  const report = book.complete(now, cells, [...rows.slice(0, limit), cells.rows]);
  const own = regionOf(book, entry);
  const { blocks, left } = formulasOf(
    cells,
    withFormulas ? rows : rows.slice(0, limit),
    own?.name ?? null,
    withFormulas ? FORMULAS_MOST : FORMULAS_SHOWN,
  );
  return {
    ...describeSheet(book, entry),
    rows: Object.fromEntries(
      rows
        .slice(0, limit)
        .map((row): [number, Shown[]] => [row, rowOf(cells, row, columns)])
        .filter(([, values]) => values.length > 0),
    ),
    ...(next === undefined ? {} : { more: `start=${next} for the next rows, up to ${cells.rows}` }),
    ...(Object.keys(blocks).length > 0 ? { formulas: blocks } : {}),
    ...(left > 0 ? { more_formulas: `${left} more; formulas=true shows up to ${FORMULAS_MOST}` } : {}),
    ...report,
    ...(sheets.length > 1
      ? { other_sheets: sheets.filter((s) => s.part !== entry.part).map((s) => s.name) }
      : {}),
    ...namesOf(book),
    ...commentsOf(book, entry),
  };
}

/** Names the workbook gives to cells, without those Excel keeps for itself. */
function namesOf(book: Workbook): Fields {
  const names = book.names.filter(
    (n) => !(n.attributes["name"] ?? "").startsWith("_xlnm.") && n.attributes["hidden"] !== "1",
  );
  return names.length > 0
    ? { names: Object.fromEntries(names.slice(0, 30).map((n) => [n.attributes["name"] ?? "", textOf(n)])) }
    : {};
}

function commentsOf(book: Workbook, { part }: SheetEntry): Fields {
  const notes = book.file.first(part, "comments");
  if (notes === undefined) return {};
  const list = [...descendants(book.file.xml(notes), "comment")].slice(0, FOUND_MOST);
  return {
    comments: Object.fromEntries(
      list.map((c) => [c.attributes["ref"] ?? "", shorten(textOf(child(c, "text") ?? ""))]),
    ),
  };
}
