// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/chart.ts — a chart drawn from the columns of a table, whose cells it follows when they change. */
import type { Chart } from "../../charts/chart";
import { askedForm, kindOf, suitedType, warnOfShares } from "../../charts/data";
import type { ChartSource } from "../../charts/part";
import { OfficeError } from "../../input/error";
import { fold, isEmpty, isFields, plainText, rename, unwrapJson } from "../../input/fields";
import type { Aliases, Fields, Notes } from "../../input/fields";
import type { Language } from "../../text/language";
import { localDate, shortDay } from "../../text/number";
import { isNaming } from "../../text/quantity";
import { areaText, sheetText } from "../formulas/address";
import { dateOf } from "../formulas/days";
import { columnNamed, dataRows, rowsOf } from "../formulas/table";
import type { TableArea } from "../formulas/table";
import { isAmount, showsClock, showsDate, showsShare, writeByCode } from "../formulas/number-code";
import type { Scalar } from "../formulas/values";

export const CHART_FIELDS = {
  type: ["kind", "chart_type", "forme"],
  x: ["categories", "category", "labels", "abscisse", "par", "by"],
  y: ["values", "series", "value", "ordonnee", "valeurs", "measures"],
  title: ["titre", "name", "caption"],
  sheet: ["table", "from", "feuille", "source"],
  stacked: ["stack", "empile"],
  horizontal: ["horizontale"],
} satisfies Aliases;

/** Where the values of a table are read, computed ones included. */
export interface TableValues {
  value: (row: number, column: number) => Scalar;
  code: (row: number, column: number) => string;
}

export const readChartRequest = (given: unknown, notes: Notes): Fields => {
  const raw = unwrapJson(given);
  return rename(isFields(raw) ? raw : { type: raw }, CHART_FIELDS, notes, "chart: ");
};

/** The chart a request describes, and the cells it follows. */
export function chartOfTable(
  request: Fields,
  table: TableArea,
  cells: TableValues,
  language: Language,
  notes: Notes,
): { chart: Chart; source: ChartSource } {
  const { area, columns } = table;
  const { first: top, last: bottom } = dataRows(table);
  const rows = rowsOf(table);
  /** Whether a column is measured: a day, a year or a number that only names is not, but what is written as an amount is. */
  const isMeasure = (at: number): boolean => {
    const code = cells.code(top, at);
    const numbers = rows.map((r) => cells.value(r, at)).filter((value) => typeof value === "number");
    if (numbers.length === 0 || showsDate(code)) return false;
    const isWritten = showsShare(code) || (isAmount(code) && !/^(?:General|0+)$/u.test(code));
    return isWritten || !isNaming(columns[at - area.left] ?? "", numbers);
  };
  const unitOf = (at: number): string => {
    const code = cells.code(top, at);
    return showsShare(code) ? "%" : (/"\s*([^"]+)"/u.exec(code.replaceAll("\u00a0", " "))?.[1]?.trim() ?? "");
  };
  const place = (name: unknown): number => {
    const wanted = fold(plainText(name));
    const at = columns.indexOf(columnNamed(plainText(name), columns) ?? "");
    const letter =
      at < 0 && /^[a-z]{1,2}$/u.test(wanted)
        ? [...wanted].reduce((sum, l) => sum * 26 + l.charCodeAt(0) - 96, 0)
        : 0;
    if (at < 0 && (letter < area.left || letter > area.right))
      throw new OfficeError(`chart: column '${plainText(name)}' is not in table ${table.name}`, {
        code: "bad_column",
        fix: `columns: ${columns.join(", ")}`,
      });
    return at < 0 ? letter : area.left + at;
  };
  const all = columns.map((_, i) => area.left + i);
  const asked = unwrapJson(request["y"]);
  const across = isEmpty(request["x"]) ? (all.find((c) => !isMeasure(c)) ?? area.left) : place(request["x"]);
  const [usual, ...others] = all.filter((c) => c !== across && isMeasure(c));
  // One axis has one unit.
  const alike = usual === undefined ? [] : [usual, ...others.filter((c) => unitOf(c) === unitOf(usual))];
  const apart = isEmpty(asked) ? others.filter((c) => !alike.includes(c)) : [];
  const measured = isEmpty(asked) ? alike.slice(0, 4) : (Array.isArray(asked) ? asked : [asked]).map(place);
  if (measured.length === 0)
    throw new OfficeError(`chart: table ${table.name} has no column of numbers to draw`, {
      code: "bad_column",
      fix: "name the columns in y",
    });
  const number = (row: number, column: number): number | null => {
    const value = cells.value(row, column);
    return typeof value === "number" ? value : null;
  };
  const code = cells.code(top, across);
  const dates = showsDate(code);
  const days = rows.map((r) => number(r, across));
  const isClock = showsClock(code);
  const monthly = dates && !isClock && days.every((d) => d === null || dateOf(d).getUTCDate() === 1);
  const labels = rows.map((r, i) => {
    const day = dates ? (days[i] ?? null) : null;
    return day === null
      ? plainText(cells.value(r, across))
      : isClock
        ? writeByCode(day, code)
        : shortDay(day, language, monthly);
  });
  const form = askedForm(request, notes, "chart type");
  const type = suitedType(
    form.type,
    rows.map((r) => number(r, measured[0] ?? area.left)),
    notes,
    "chart",
  );
  const kind = kindOf(type, labels, form.isFlat);
  const nameOf = (column: number): string => columns[column - area.left] ?? "";
  if (apart.length > 0)
    notes.fix(
      `chart: ${apart.map(nameOf).join(", ")} left out, in another unit: a chart of their own shows them`,
    );
  const unit = unitOf(measured[0] ?? area.left);
  const share = unit === "%";
  const at = (column: number, from = top, to = bottom): string =>
    `${sheetText(table.sheet)}!${areaText({ top: from, bottom: to, left: column, right: column }, true)}`;
  const used = kind === "pie" || kind === "doughnut" ? measured.slice(0, 1) : measured;
  const shares = used.filter((column) => unitOf(column) === "%");
  if (shares.length > 0 && shares.length < used.length) warnOfShares(shares.map(nameOf), notes, "chart");
  if (labels.length > 60 && kind !== "line" && kind !== "scatter")
    notes.warn(
      `chart on ${labels.length} rows: summarise the table first, a chart reads best under 30 categories`,
    );
  return {
    chart: {
      kind,
      title: plainText(request["title"]),
      unit: share ? "" : unit,
      share,
      categories: labels,
      ...(form.isStacked && (kind === "column" || kind === "bar" || kind === "area")
        ? { stack: "stacked" as const }
        : {}),
      ...(kind === "scatter"
        ? {
            axes: {
              x: nameOf(across),
              y: used.length === 1 ? nameOf(used[0] ?? 0) : "",
            },
          }
        : {}),
      series: used.map((column) => ({
        name: nameOf(column),
        values: rows.map((r) => number(r, column)),
        ...(kind === "scatter" ? { xs: days.map((d) => d ?? 0) } : {}),
      })),
    },
    source: {
      categories: at(across),
      series: used.map((column) => ({
        name: at(column, area.top, area.top),
        values: at(column),
        xs: at(across),
      })),
      ...(dates ? { days: { values: days, code: monthly ? localDate("mmm\\ yy", language) : code } } : {}),
    },
  };
}
