// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/table.ts — a table as formulas know it: its rows, its columns found by name, the references that read a part of it. */
import { OfficeError } from "../../input/error";
import { fold, nearest } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { isSameName } from "./address";
import type { Area } from "./address";

export interface TableArea {
  name: string;
  /** Its sheet, whose name designates it too. */
  sheet: string;
  /** Header and total row included. */
  area: Area;
  columns: readonly string[];
  totals: boolean;
  /** Its header is not shown: its first row holds data. */
  isBare?: boolean;
}

/** Rows of data of a table: its header and total left out. */
export const dataRows = ({
  area,
  totals,
  isBare = false,
}: Pick<TableArea, "area" | "totals" | "isBare">): { first: number; last: number } => ({
  first: area.top + (isBare ? 0 : 1),
  last: area.bottom - (totals ? 1 : 0),
});

/** The same rows, one by one. */
export function rowsOf(table: TableArea): number[] {
  const { first, last } = dataRows(table);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** Whether two headers are the same one, whatever their case and accents; "Margin" and "Margin %" are not. */
export function isSameColumn(a: string, b: string): boolean {
  const signs = (text: string): string => text.replace(/[\p{L}\p{M}\p{N}\s_.,;:()'’-]/gu, "");
  return isSameName(a, b) || (fold(a) !== "" && fold(a) === fold(b) && signs(a) === signs(b));
}

/** The column a name designates, whatever its case and accents: the nearest one first. */
export function columnNamed(name: string, columns: readonly string[]): string | undefined {
  const wanted = fold(name);
  return (
    columns.find((c) => c === name) ??
    columns.find((c) => isSameName(c, name)) ??
    columns.find((c) => isSameColumn(c, name)) ??
    columns.find((c) => wanted !== "" && fold(c) === wanted)
  );
}

/** The same; a near miss is accepted and said, unless its digits differ ("CA 2025" is not "CA 2026"). */
export function findColumn(name: string, columns: readonly string[], where: string, notes: Notes): string {
  const exact = columnNamed(name, columns);
  if (exact !== undefined) return exact;
  const digits = (text: string): string => text.replace(/\D/gu, "");
  const near = nearest(
    name,
    columns.filter((c) => digits(c) === digits(name)),
  );
  if (near === null)
    throw new OfficeError(`${where}: there is no column '${name}'`, {
      code: "bad_column",
      fix: `columns: ${columns.join(", ")}`,
    });
  notes.fix(`${where}: column '${name}' read as '${near}'`);
  return near;
}

/** The price of one piece, a rate, a mean, by their names: their sum says nothing. */
export const isRate = (name: string): boolean =>
  /(?:^|_)(?:taux|rate|ratio|pourcent(?:age)?|percent(?:age)?|pct|moy(?:en(?:ne)?)?|average|avg|mean|prozent|durchschnitt|unitaires?|unitari[oa]|p_?u|unit_(?:price|cost|rate)|(?:price|cost)_(?:per|each)(?:_\w+)?|prix_au_\w+|(?:einzel|stuck)preis)(?:_|$)/u.test(
    fold(name),
  );

/** Characters a column name escapes with "'" inside a formula. */
const escapeName = (name: string): string => name.replace(/['#[\]@]/gu, "'$&");
/** One column on the row of the formula, or those from it to `last`. */
export const rowReference = (table: string, column: string, last?: string): string =>
  `${table}[[#This Row],[${escapeName(column)}]${last === undefined ? "" : `:[${escapeName(last)}]`}]`;
/** All the data of a column, or of those from it to `last`. */
export const columnReference = (table: string, column: string, last?: string): string =>
  last === undefined
    ? `${table}[${escapeName(column)}]`
    : `${table}[[${escapeName(column)}]:[${escapeName(last)}]]`;

/** What a reference names: Sales[Cost], [@[Unit price]], Sales[[#Totals],[Cost]:[Margin]]. */
interface TableReference {
  /** "" for the table of the cell. */
  table: string;
  columns: string[];
  /** "this row", "headers", "totals", "all" or "data". */
  rows: string;
}
export function readTableReference(text: string): TableReference {
  const open = text.indexOf("[");
  const isRow = text.startsWith("@", open + 1);
  const inside = text.slice(open + (isRow ? 2 : 1), -1);
  const items = inside.startsWith("[")
    ? Array.from(inside.matchAll(/\[((?:[^[\]']|'.)*)\]/gu), (m) => m[1] ?? "")
    : inside
      ? [inside]
      : [];
  const [keywords, names] = [true, false].map((is) => items.filter((i) => i.startsWith("#") === is));
  const rows = (keywords ?? []).map((k) => k.slice(1).toLowerCase());
  return {
    table: text.slice(0, open),
    columns: (names ?? []).map((name) => name.replace(/'(.)/gu, "$1")),
    rows: isRow || rows.includes("this row") ? "this row" : (rows[0] ?? "data"),
  };
}

/** The cells a reference to a table reads from a row; null when it has no such column, or no total. */
export function tableCells(table: TableArea, { columns, rows }: TableReference, row: number): Area | null {
  const { area, totals } = table;
  const places = columns.map((name) => table.columns.findIndex((c) => isSameName(c, name)));
  if (places.includes(-1) || (rows === "totals" && !totals)) return null;
  const [left, right] = places.length
    ? [area.left + Math.min(...places), area.left + Math.max(...places)]
    : [area.left, area.right];
  const { first, last } = dataRows(table);
  switch (rows) {
    case "this row":
      return { left, right, top: row, bottom: row };
    case "headers":
      return { left, right, top: area.top, bottom: area.top };
    case "totals":
      return { left, right, top: area.bottom, bottom: area.bottom };
    case "all":
      return { left, right, top: area.top, bottom: area.bottom };
    default:
      return { left, right, top: first, bottom: last };
  }
}
