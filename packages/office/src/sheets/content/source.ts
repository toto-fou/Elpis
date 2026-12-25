// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/source.ts — the rows of a file of the workspace: CSV, JSON, or a sheet of another workbook. */
import type { Context } from "../../input/context";
import { OfficeError } from "../../input/error";
import { decodeText, parseCsv, readRecords, withHeader } from "../../input/records";
import type { Records } from "../../input/records";
import { momentSerial } from "../../text/number";
import { showsDate } from "../formulas/number-code";
import { CellError } from "../formulas/values";
import { Workbook } from "../workbook";

/** Rows of a sheet: those of its first table, or of all its cells; the first row with several texts is the header. */
function sheetRecords(bytes: Uint8Array, wanted: string, now: Date): Records {
  const book = Workbook.open(bytes);
  const entry = book.sheet(wanted);
  const cells = book.cells(entry);
  book.complete(momentSerial(now), cells);
  const table = book.tablesOn(entry.part)[0];
  const area = table?.area ?? { top: 1, left: 1, bottom: cells.rows, right: cells.columns };
  const across = Array.from({ length: area.right - area.left + 1 }, (_, i) => area.left + i);
  const isHeader = (row: number): boolean => {
    const values = across.map((c) => cells.value(row, c));
    return (
      values.filter((v) => typeof v === "string" && v.trim() !== "").length >= Math.min(2, across.length)
    );
  };
  const numbers = cells.rowNumbers(area.top, area.bottom - (table?.totals ? 1 : 0));
  const top = table ? area.top : (numbers.find(isHeader) ?? area.top);
  const read = (row: number, at: number): unknown => {
    const value = cells.value(row, at);
    if (value instanceof CellError) return value.code;
    return typeof value === "number" && showsDate(cells.codeOf(row, at)) ? cells.shown(row, at) : value;
  };
  const rows = numbers.filter((r) => r > top).map((r) => across.map((c) => read(r, c)));
  const first = numbers.find((r) => r > top) ?? top + 1;
  return {
    headers: across.map((c) => String(cells.shown(top, c) ?? "")),
    rows: rows.filter((r) => r.some((v) => v !== null && v !== "")),
    codes: across.map((c) => {
      const code = cells.codeOf(first, c);
      return code === "General" || showsDate(code) ? undefined : code;
    }),
  };
}

const READABLE = new Set(["csv", "tsv", "txt", "json", "jsonl", "ndjson", "xlsx", "xlsm"]);

/** Records of a data file of the workspace: CSV, JSON, JSON lines, or a sheet of a workbook ("file.xlsx#Sheet"). */
export async function readSource(
  path: string,
  { file, now }: Pick<Context, "file" | "now">,
): Promise<Records> {
  const [, name = path, sheet = ""] = /^(.*?\.xls[xm])#(.+)$/iu.exec(path) ?? [];
  const extension = /\.([a-z]+)$/iu.exec(name)?.[1]?.toLowerCase() ?? "";
  if (!READABLE.has(extension))
    throw new OfficeError(`${name}: this format is not read as data`, {
      code: "wrong_format",
      fix: "source = a .csv, .tsv, .json, .jsonl or .xlsx file",
    });
  const bytes = await file(name);
  if (extension.startsWith("xls")) return { ...sheetRecords(bytes, sheet, now), literal: true };
  const text = decodeText(bytes);
  if (extension === "json" || extension === "jsonl" || extension === "ndjson") {
    const lines = text.split(/\r?\n/u).filter((l) => l.trim());
    const read = (part: string): unknown => {
      try {
        return JSON.parse(part) as unknown;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        throw new OfficeError(`${name}: ${error.message}`, {
          code: "bad_data",
          fix: "the file is not valid JSON",
        });
      }
    };
    const value = extension === "json" ? read(text) : lines.map(read);
    return { ...readRecords(value, name), literal: true };
  }
  const rows = parseCsv(text, extension === "tsv" ? "\t" : undefined);
  if (rows.length === 0)
    throw new OfficeError(`${name} is empty`, { code: "bad_data", fix: "give a file with rows" });
  return { ...withHeader(rows, [], true), literal: true };
}
