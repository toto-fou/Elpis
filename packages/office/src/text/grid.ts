// SPDX-License-Identifier: MIT
/** packages/office/src/text/grid.ts — a table made to be read, in a document or on a slide: its texts, the columns of numbers, its total, and the width each column needs. */
import { OfficeError } from "../input/error";
import { plainText } from "../input/fields";
import type { Notes } from "../input/fields";
import { readColumn } from "./quantity";
import { readRecords } from "../input/records";
import { withoutMarks } from "./inline";
import type { Language } from "./language";
import { textWidth } from "./measure";
import type { Face } from "./measure";
import { decimalsOf, writeNumber } from "./number";

export interface Grid {
  /** Empty when the table has no header. */
  headers: readonly string[];
  /** Texts in Markdown, as many in each row. */
  rows: readonly (readonly string[])[];
  /** Columns set to the right: numbers, amounts, changes. */
  numeric: readonly boolean[];
  /** The last row sums the others up. */
  total: boolean;
  /** A part of a table cut in several: the size and the columns they all have. */
  shared?: { size: number; widths: readonly number[] };
}

const NUMBER = /^[~≈<>]?\s*\(?[+\-−±]?\s*[€$£¥]?\s*\d[\d\s\u00a0\u202f.,'’]*(?:\s*[^\s\d]{1,6})?\)?$/u;
const NOTHING = /^(?:[-–—]|n\/?[acd]|n\.[acd]\.?|)$/iu;
const TOTAL = /^\W*(?:grand |sous-)?(?:total|totaux|somme|sum|summe|ensemble|gesamt|totale)\b/iu;

/** The texts of a column: its numbers all written with the same decimals. */
function columnTexts(name: string, values: readonly unknown[], language: Language): string[] {
  const numbers = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const grouped = numbers.length > 0 && readColumn(name, numbers, language).code !== "0";
  const style = { divisor: 1, decimals: decimalsOf(numbers), before: "", after: "" };
  return values.map((v) =>
    typeof v === "number" && grouped
      ? writeNumber(v, style, language)
      : typeof v === "boolean"
        ? v
          ? "✓"
          : "–"
        : plainText(v).trim(),
  );
}

/** A table of texts, with what its columns and its last row are. */
export function gridOf(headers: readonly string[], rows: readonly (readonly string[])[]): Grid {
  const count = Math.max(headers.length, rows[0]?.length ?? 0);
  return {
    headers: headers.some(Boolean) ? headers : [],
    rows,
    numeric: Array.from({ length: count }, (_, i) => {
      const filled = rows.map((row) => withoutMarks(row[i] ?? "").trim()).filter((t) => !NOTHING.test(t));
      // Years and ranks in the first column name the rows.
      const isName = i === 0 && count > 1 && filled.every((t) => /^\d{1,4}$/u.test(t));
      return filled.length > 0 && !isName && filled.every((t) => NUMBER.test(t));
    }),
    total: rows.length > 2 && TOTAL.test(withoutMarks(rows.at(-1)?.[0] ?? "")),
  };
}

/** A table from what a model sends: {header, rows}, records, rows, CSV or Markdown; a row longer than the header is told. */
export function readGrid(given: unknown, language: Language, where: string, notes: Notes): Grid {
  const { headers, rows } = readRecords(given, where);
  if (rows.length === 0)
    throw new OfficeError(`${where}: the table has no rows`, {
      code: "bad_data",
      fix: "give at least one row",
    });
  if (headers.some(Boolean) && headers.at(-1) === "")
    notes.warn(`${where}: a row has more cells than the header: the last column has no title`);
  const columns = headers.map((name, i) =>
    columnTexts(
      name,
      rows.map((row) => row[i]),
      language,
    ),
  );
  return gridOf(
    headers,
    rows.map((_, r) => columns.map((column) => column[r] ?? "")),
  );
}

/** Width of each column so that the table is `width` wide: what is asked, else what the texts need, the longest wrapped first. `isTight`: some words are cut. */
export function columnWidths(
  { headers, rows }: Grid,
  width: number,
  face: Face,
  padding: number,
  shares: readonly number[] = [],
): { widths: number[]; isTight: boolean } {
  const count = Math.max(headers.length, rows[0]?.length ?? 0);
  const needs = Array.from({ length: count }, (_, i) => {
    const cells = [
      ...rows.map((row) => ({ text: withoutMarks(row[i] ?? "").trim(), bold: false })),
      { text: withoutMarks(headers[i] ?? ""), bold: true },
    ];
    let [whole, least] = [0, 0];
    for (const { text, bold } of cells) {
      whole = Math.max(whole, textWidth(text, { ...face, bold }));
      // A number stays on one line.
      for (const word of NUMBER.test(text) ? [text] : text.split(/\s+/u))
        least = Math.max(least, textWidth(word, { ...face, bold }));
    }
    return { whole: whole + padding, least: Math.min(least, width * 0.4) + padding };
  });
  if (shares.length === count) {
    const all = shares.reduce((sum, share) => sum + share, 0);
    const widths = shares.map((share) => (share * width) / all);
    return { widths, isTight: needs.some((need, i) => need.least > (widths[i] ?? 0) + 1) };
  }
  const [whole, least] = [needs.reduce((s, n) => s + n.whole, 0), needs.reduce((s, n) => s + n.least, 0)];
  if (whole <= width) {
    // The room left goes half to every column alike, half to the wide ones.
    const spare = width - whole;
    const widths = needs.map((n) => n.whole + spare / (2 * count) + (spare * n.whole) / (2 * whole));
    return { widths, isTight: false };
  }
  if (least >= width) return { widths: needs.map((n) => (n.least * width) / least), isTight: least > width };
  const share = (width - least) / (whole - least);
  return { widths: needs.map((n) => n.least + (n.whole - n.least) * share), isTight: false };
}
