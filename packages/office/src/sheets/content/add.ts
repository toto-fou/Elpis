// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/add.ts — sheets asked by a request, added to a new workbook or to an existing one: planned, composed, computed, written with their native charts. */
import type { Context } from "../../input/context";
import { OfficeError } from "../../input/error";
import { fold, isEmpty, isFields, plainText, unwrapJson } from "../../input/fields";
import type { Fields, Notes } from "../../input/fields";
import { labels } from "../../text/language";
import type { Language } from "../../text/language";
import { areaText, columnName } from "../formulas/address";
import type { TableArea } from "../formulas/table";
import { BOARD_WIDTH, Composer } from "./compose";
import type { Setting } from "./compose";
import { writeDraft } from "./write-draft";
import { shownValue } from "../formulas/number-code";
import { isOnePage, mapOf, planSheets, readSpec } from "./plan";
import type { Plan } from "./plan";
import { chartOfTable } from "./chart";
import { CHART_COLUMNS, CHART_ROWS, drawingOf, placeChart } from "./drawing";
import type { ChartPlace } from "./drawing";
import { readRecords } from "../../input/records";
import type { Records } from "../../input/records";
import { readSource } from "./source";

/** Rows of a summary shown in the answer. */
const SHOWN_ROWS = 12;
const SHEET_EXAMPLE = {
  name: "Sales",
  data: [{ Month: "Jan", Revenue: 1200, Cost: 800 }],
  formulas: { Margin: "=[Revenue]-[Cost]" },
  totals: true,
};

/** A sheet as it is asked, with the records it gives. */
interface SheetRequest {
  spec: Fields;
  data: Records | null;
}

/** Reads the sheets of a request, with the data files they name. */
export const readSheetRequests = (
  given: readonly unknown[],
  context: Pick<Context, "file" | "now">,
  notes: Notes,
): Promise<SheetRequest[]> =>
  Promise.all(
    given.map(async (item, i) => {
      const read = unwrapJson(item);
      if (!isFields(read))
        throw new OfficeError(`sheets[${i}] is not an object`, {
          code: "bad_data",
          fix: "each sheet is {name, data, …}",
          example: SHEET_EXAMPLE,
        });
      const spec = readSpec(read, notes, `sheets[${i}]`);
      const name = plainText(spec["name"]) || `sheets[${i}]`;
      const data = !isEmpty(spec["source"])
        ? await readSource(plainText(spec["source"]), context)
        : isEmpty(spec["data"])
          ? null
          : readRecords(spec["data"], name, spec["columns"] as string[]);
      return { spec, data };
    }),
  );

/** The words that tell the language of the sheets asked: their titles, then their data. */
export const wordsOf = (sheets: readonly SheetRequest[]): unknown[] =>
  sheets.map(({ spec, data }) => [
    [spec["name"], spec["title"], spec["note"], Object.keys(mapOf(spec["formulas"]))],
    [data?.headers, data?.rows.slice(0, 30)],
  ]);

/** Adds the sheets asked to a workbook; returns what the model learns of them. */
export function addSheets(sheets: readonly SheetRequest[], setting: Setting): Fields {
  const { book, language, notes, theme, blocks } = setting;
  const taken = {
    sheets: new Set(book.sheetNames.map((name) => name.toLowerCase())),
    tables: new Set(
      [...blocks.map((b) => b.name), ...book.names.map((n) => n.attributes["name"] ?? "")].map((name) =>
        name.toLowerCase(),
      ),
    ),
  };
  const plans = planSheets(
    sheets.map((s) => s.spec),
    sheets.map((s) => s.data),
    taken,
    language,
    notes,
    SHEET_EXAMPLE,
  );
  const composer = new Composer(plans, setting);
  for (const plan of plans) composer.draft(plan);
  const { calculator, tables } = composer;
  for (const plan of plans) {
    const part = book.addSheet(plan.name);
    const drawing = plan.charts.length > 0 ? drawingOf(book.file, part) : null;
    const widths = writeDraft(composer.draft(plan), part, drawing?.id ?? null, setting, calculator);
    for (const [n, request] of plan.charts.entries()) {
      const table = tableFor(request, plan, tables);
      const drawn = chartOfTable(request, table, composer.cellsOf(table.sheet), language, notes);
      if (drawing) placeChart(book.file, drawing.part, drawn, chartPlace(plan, widths, n), theme, language);
    }
  }
  return { sheets: plans.map((plan) => describe(plan, composer, language)), ...calculator.report() };
}

/** The table a chart draws: the one it names, that of its sheet, or the first one. */
function tableFor(request: Fields, plan: Plan, tables: readonly TableArea[]): TableArea {
  const wanted = fold(plainText(request["sheet"]));
  const found = wanted
    ? tables.find((t) => fold(t.sheet) === wanted || fold(t.name) === wanted)
    : (plan.table ?? tables[0]);
  if (found === undefined)
    throw new OfficeError(`sheet '${plan.name}': no table for the chart`, {
      code: "bad_table",
      fix: `sheet = one of: ${tables.map((t) => t.sheet).join(", ") || "add a sheet with data"}`,
    });
  return found;
}

const GUTTER = 12;
/** Where the n-th chart goes: right of the table, or two abreast under the key figures, a last one alone over the whole width. */
function chartPlace(plan: Plan, widths: readonly number[], n: number): ChartPlace {
  const count = plan.charts.length;
  if (plan.table) {
    // On paper, a sheet that takes several pages has them all on the first, on two lines.
    const across = isOnePage(plan.table) ? 1 : Math.max(Math.min(count, 2), Math.ceil(count / 2));
    const row = plan.top + Math.floor(n / across) * (CHART_ROWS + 1);
    return { row, column: plan.table.area.right + 2 + (n % across) * CHART_COLUMNS };
  }
  const alone = n === count - 1 && n % 2 === 0;
  const half = BOARD_WIDTH / 2;
  const from = n % 2 === 0 ? 0 : half + GUTTER / 2;
  const to = alone || n % 2 === 1 ? BOARD_WIDTH : half - GUTTER / 2;
  const at = (pixels: number): { column: number; offset: number } => {
    let left = Math.min(
      pixels,
      widths.reduce((sum, w) => sum + w, 0),
    );
    let column = 1;
    while (column < widths.length && left >= (widths[column - 1] ?? 0)) left -= widths[column++ - 1] ?? 0;
    return { column, offset: left };
  };
  return { row: plan.top + Math.floor(n / 2) * (CHART_ROWS + 1), ...at(from), width: to - from, end: at(to) };
}

/** What the model learns of a sheet: where things are and what the formulas give. */
function describe(plan: Plan, composer: Composer, language: Language): Fields {
  const { table, name, cards, charts, records, pivot } = plan;
  const { value, code } = composer.cellsOf(name);
  const shown = (row: number, column: number): unknown => shownValue(value(row, column), code(row, column));
  const answer: Fields = { sheet: name };
  if (table) {
    const { area, columns } = table;
    const rowOf = (row: number): unknown[] => columns.map((_, i) => shown(row, i + 1));
    answer["table"] = table.name;
    answer["range"] = areaText(area);
    answer["rows"] = records?.rows.length ?? 0;
    answer["columns"] = Object.fromEntries(columns.map((c, i) => [columnName(i + 1), c]));
    if (pivot)
      answer["first_rows"] = Array.from({ length: Math.min(SHOWN_ROWS, records?.rows.length ?? 0) }, (_, i) =>
        rowOf(area.top + 1 + i),
      );
    const { total } = labels(language);
    if (table.totals)
      answer["total"] = Object.fromEntries(
        rowOf(area.bottom).flatMap((v, i) => (v === null || v === total ? [] : [[columns[i], v]])),
      );
  }
  if (cards)
    answer["kpis"] = Object.fromEntries(
      cards.items.map((_, i) => {
        const row = cards.top + Math.floor(i / cards.across) * cards.height;
        const column = (i % cards.across) + 1;
        return [shown(row, column), shown(row + 1, column)];
      }),
    );
  if (charts.length > 0) answer["charts"] = charts.length;
  return answer;
}
