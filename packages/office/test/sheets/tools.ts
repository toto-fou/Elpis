// SPDX-License-Identifier: MIT
/** packages/office/test/sheets/tools.ts — builds, edits and reads workbooks in one line, for the tests of this folder. */
import { expect } from "vitest";

import { OfficeError } from "../../src/input/error";
import { Notes } from "../../src/input/fields";
import type { Fields } from "../../src/input/fields";
import type { RefusalDetails } from "../../src/input/error";
import { createWorkbook } from "../../src/sheets/create";
import { editWorkbook } from "../../src/sheets/edit";
import { readReference } from "../../src/sheets/formulas/address";
import { CellError } from "../../src/sheets/formulas/values";
import { Workbook } from "../../src/sheets/workbook";
import { contextOf } from "../context";
import type { Made } from "../context";

export { contextOf, NOW } from "../context";

export async function create(request: Fields, files?: Readonly<Record<string, Uint8Array>>): Promise<Made> {
  const notes = new Notes();
  const made = await createWorkbook(request, contextOf(files), notes);
  return { ...made, fixes: notes.fixes, warnings: notes.warnings };
}

export async function edit(bytes: Uint8Array, ...ops: Fields[]): Promise<Made> {
  const notes = new Notes();
  const made = await editWorkbook(bytes, { ops }, contextOf(), notes);
  return { ...made, fixes: notes.fixes, warnings: notes.warnings };
}

/** The value of a cell ("B2", "Sales!B2"), an error as its code. */
export function valueAt(bytes: Uint8Array, place: string): unknown {
  const { sheet = null, from } = readReference(place) ?? {};
  const book = Workbook.open(bytes);
  const cells = book.cells(sheet === null ? book.sheet(1) : book.sheet(sheet));
  const value = cells.value(from?.row ?? 1, from?.column ?? 1);
  return value instanceof CellError ? value.code : value;
}

/** The formula of a cell, or null. */
export function formulaAt(bytes: Uint8Array, place: string): string | null {
  const { sheet = null, from } = readReference(place) ?? {};
  const book = Workbook.open(bytes);
  const cells = book.cells(sheet === null ? book.sheet(1) : book.sheet(sheet));
  return cells.cell(from?.row ?? 1, from?.column ?? 1)?.formula?.text ?? null;
}

/** The refusal a call ends with. */
export async function refusal(call: Promise<unknown>): Promise<RefusalDetails & { message: string }> {
  const error: unknown = await call.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(OfficeError);
  return error as OfficeError;
}

/** The workbook most tests start from: sales by month, a computed margin, a total, a status, a summary with a chart. */
export const SALES: Fields = {
  title: "Sales 2026",
  lang: "en",
  sheets: [
    {
      name: "Summary",
      title: "Sales 2026",
      kpis: [
        { label: "Revenue", value: "=SUM(Sales[Revenue])", note: "4 months" },
        { label: "Margin rate", value: "=SUM(Sales[Margin])/SUM(Sales[Revenue])" },
      ],
      charts: [
        { type: "bar", x: "Month", y: ["Revenue", "Cost"], title: "Revenue and cost", sheet: "Sales" },
      ],
    },
    {
      name: "Sales",
      data: [
        { Month: "2026-01-01", Revenue: "$1,200", Cost: "$800", Status: "Done" },
        { Month: "2026-02-01", Revenue: "$1,350", Cost: "$860", Status: "Done" },
        { Month: "2026-03-01", Revenue: "$1,280", Cost: "$845", Status: "Late" },
        { Month: "2026-04-01", Revenue: "$1,510", Cost: "$930", Status: "Open" },
      ],
      formulas: { Margin: "=[Revenue]-[Cost]" },
      totals: true,
      highlight: { Status: "status" },
      choices: { Status: ["Done", "Open", "Late"] },
    },
  ],
};
