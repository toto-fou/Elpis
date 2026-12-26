// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/cells/region.ts — where the data of any sheet is: its table, or the largest block under a row of titles. */
import { fold, isEmpty } from "../../input/fields";
import type { Area } from "../formulas/address";
import type { TableArea } from "../formulas/table";
import type { SheetCells } from "./cells";
import type { SheetEntry, Workbook } from "../workbook";

export interface Region extends TableArea {
  /** Part of the table when Excel knows one. */
  part: string | null;
}
/** Rows looked at to find the titles. */
const TITLES_WITHIN = 200;

/** Runs of texts side by side in a row: the titles a block may have. */
function titleRuns(cells: SheetCells, row: number): { left: number; right: number }[] {
  const runs: { left: number; right: number }[] = [];
  for (let column = 1; column <= cells.columns; column++) {
    const value = cells.shown(row, column);
    if (typeof value !== "string" || value.trim() === "") continue;
    const last = runs.at(-1);
    if (last?.right === column - 1) last.right = column;
    else runs.push({ left: column, right: column });
  }
  return runs.filter(({ left, right }) => right > left || cells.columns === 1);
}

/** The block under titles: its rows, and the columns beside them that hold something though they have no title. */
function blockUnder(cells: SheetCells, top: number, titles: { left: number; right: number }): Area {
  let { left, right } = titles;
  let bottom = top;
  for (;;) {
    while (!cells.isBlank(bottom + 1, left, right)) bottom += 1;
    const holds = (column: number): boolean => {
      if (column < 1 || column > cells.columns) return false;
      for (let row = top + 1; row <= bottom; row++) if (!cells.isBlank(row, column, column)) return true;
      return false;
    };
    if (holds(left - 1)) left -= 1;
    else if (holds(right + 1)) right += 1;
    else return { top, left, bottom, right };
  }
}

/** The data of a sheet; null when it holds no row of titles over values. */
export function regionOf(book: Workbook, entry: SheetEntry): Region | null {
  const tables = book.tablesOn(entry.part, entry.name);
  const size = ({ area }: TableArea): number => (area.bottom - area.top) * (area.right - area.left + 1);
  const [table] = tables.sort((a, b) => size(b) - size(a));
  if (table) return table;
  const cells = book.cells(entry);
  let best: Region | null = null;
  const seen: Area[] = [];
  for (const top of cells.rowNumbers().slice(0, TITLES_WITHIN))
    for (const titles of titleRuns(cells, top)) {
      if (seen.some((a) => top <= a.bottom && titles.left <= a.right && titles.right >= a.left)) continue;
      const area = blockUnder(cells, top, titles);
      const { left, bottom, right } = area;
      if (bottom === top) continue;
      seen.push(area);
      const across = Array.from({ length: right - left + 1 }, (_, i) => left + i);
      const label = across.map((column) => cells.shown(bottom, column)).find((v) => typeof v === "string");
      const region: Region = {
        name: entry.name,
        sheet: entry.name,
        area,
        columns: across.map((c) => String(cells.shown(top, c) ?? "").trim()),
        totals:
          bottom > top + 1 && /^(?:sous_|grand_)?tota(?:l|ux|le)(?:_|$)|^sum(?:me)?$/u.test(fold(label)),
        part: null,
      };
      if (best === null || size(region) > size(best)) best = region;
    }
  return best;
}

/** Every block of data of the workbook: tables under their name, others under a provisional one that `namesToCells` turns into cells. */
export function blocksOf(book: Workbook): Region[] {
  const { tables } = book;
  const plain = book.sheets.flatMap((entry, i) => {
    const region = tables.some((t) => t.sheet === entry.name) ? null : regionOf(book, entry);
    return region ? [{ ...region, name: `_block${i + 1}` }] : [];
  });
  return [...tables, ...plain];
}

/** A sheet, with its data when it has some. */
export interface Place {
  entry: SheetEntry;
  cells: SheetCells;
  region: Region | null;
}

/** The sheet a request names, by its name or by that of a table it holds. */
export function placeOf(book: Workbook, wanted: unknown): Place {
  const table = isEmpty(wanted) ? undefined : book.tables.find((t) => fold(t.name) === fold(wanted));
  const entry = book.sheet(table?.sheet ?? wanted);
  return { entry, cells: book.cells(entry), region: table ?? regionOf(book, entry) };
}
