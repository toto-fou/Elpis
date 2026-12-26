// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/pivot.ts — a summary of another table: its distinct values become rows, and columns if asked, and live formulas compute each cell from the source. */
import { OfficeError } from "../../input/error";
import {
  choose,
  fold,
  isEmpty,
  isFields,
  plainText,
  rename,
  unwrapJson,
  wholeNumber,
} from "../../input/fields";
import type { Aliases, Fields, Notes } from "../../input/fields";
import type { Language } from "../../text/language";
import { extentOf, shortDay } from "../../text/number";
import { dateOf, serialOf } from "../formulas/days";
import { writeByCode } from "../formulas/number-code";
import type { TableArea } from "../formulas/table";
import { listOf, distinctNames } from "./plan";
import type { Records } from "../../input/records";
import { columnReference, findColumn, rowsOf } from "../formulas/table";
import { toText } from "../formulas/values";
import type { Scalar } from "../formulas/values";

export const PIVOT_FIELDS = {
  from: ["of", "source", "table", "sheet", "data", "de"],
  rows: ["row", "index", "by", "group_by", "lignes", "par"],
  columns: ["column", "cols", "across", "colonnes"],
  values: ["value", "measures", "aggregate", "aggfunc", "valeurs", "mesures"],
  period: ["freq", "grain", "frequency", "periode", "every"],
  sort: ["order", "tri"],
  top: ["limit", "max_rows"],
} satisfies Aliases;
const MEASURES = {
  sum: ["somme", "total", "add"],
  average: ["avg", "mean", "moyenne"],
  count: ["nombre", "nb", "n", "size"],
  min: ["minimum"],
  max: ["maximum"],
} as const;
type Measure = keyof typeof MEASURES;
/** The names of the measures in French; elsewhere, those they are asked by. */
const FRENCH: Readonly<Partial<Record<Measure, string>>> = { average: "moyenne", count: "nombre" };
const PERIODS = {
  day: ["jour", "daily", "d"],
  week: ["semaine", "weekly", "w"],
  month: ["mois", "monthly", "m", "me", "ms"],
  quarter: ["trimestre", "quarterly", "q", "qe", "qs"],
  half: ["semestre", "semester", "half_year", "h"],
  year: ["annee", "an", "yearly", "annual", "y", "ye", "ys"],
} as const;
type Period = keyof typeof PERIODS;
/** What each period is: its days or its months, the format of its first day, its name. */
const PERIOD: Readonly<
  Record<Period, { days: number; months: number; format: string; fr: string; en: string }>
> = {
  day: { days: 1, months: 0, format: "date", fr: "Jour", en: "Day" },
  week: { days: 7, months: 0, format: "date", fr: "Semaine", en: "Week" },
  month: { days: 0, months: 1, format: "mmm yyyy", fr: "Mois", en: "Month" },
  quarter: { days: 0, months: 3, format: "mmm yyyy", fr: "Trimestre", en: "Quarter" },
  half: { days: 0, months: 6, format: "mmm yyyy", fr: "Semestre", en: "Half-year" },
  year: { days: 0, months: 12, format: "yyyy", fr: "Année", en: "Year" },
};
/** The orders of the groups: the largest first, the smallest first, or that of their names. */
const SORTS = {
  largest: ["desc", "descending", "decroissant", "value", "value_desc", "valeur"],
  smallest: ["asc", "ascending", "croissant", "value_asc"],
  label: ["name", "alpha", "alphabetical", "alphabetique", "nom", "date", "chronological", "none"],
} as const;
const GROUPS_MAX = 2_000;
const ACROSS_MAX = 24;
/** Days from the first to the last over which a date is grouped by month. */
const DAYS_MOST = 31;

const isFrench = (language: Language): boolean => language.startsWith("fr");

/** The table summarised, its formulas computed. */
interface PivotSource {
  table: TableArea;
  values: (column: string) => Scalar[];
  isDate: (column: string) => boolean;
  /** The format code of a column of times. */
  clock: (column: string) => string | null;
}
interface PivotShape {
  records: Records;
  formulas: Record<string, string>;
  formats: Record<string, string>;
  /** Total of each computed column: a function, or a formula on the source. */
  totals: Record<string, string>;
  /** Some of its cells hold nothing: a month without any value has no least one. */
  hasGaps: boolean;
}

/** First day of the period a day belongs to. */
function startOf(serial: number, period: Period): number {
  const day = Math.floor(serial);
  if (period === "day") return day;
  const date = dateOf(day);
  if (period === "week") return day - ((date.getUTCDay() + 6) % 7);
  const month = date.getUTCMonth();
  return serialOf(date.getUTCFullYear(), month - (month % PERIOD[period].months), 1);
}
function nextOf(serial: number, period: Period): number {
  const { days, months } = PERIOD[period];
  if (months === 0) return serial + days;
  const date = dateOf(serial);
  return serialOf(date.getUTCFullYear(), date.getUTCMonth() + months, 1);
}

/** One of the columns the rows, or the headers, are made of. */
interface Level {
  column: string;
  /** Its name in the summary. */
  label: string;
  period: Period | null;
  /** The format code of its times. */
  clock?: string | null;
  /** Whether some rows have none: they are in no group. */
  isPartial: boolean;
  keys: Scalar[];
}

const wild = (value: Scalar): boolean => typeof value === "string" && /[*?~]/u.test(value);
const signed = (value: Scalar): boolean => typeof value === "string" && /^[=<>]/u.test(value);

/** The criteria that keep the rows of a level equal to `cell`, a reference or a constant. */
function criteria(table: string, { column, period, keys }: Level, cell: string): string {
  const range = columnReference(table, column);
  if (period === null) {
    const plain = keys.some(wild)
      ? `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(${cell},"~","~~"),"*","~*"),"?","~?")`
      : cell;
    return `${range},${keys.some((k) => wild(k) || signed(k)) ? `"="&${plain}` : plain}`;
  }
  const { days, months } = PERIOD[period];
  const end = months === 0 ? `${cell}+${days}` : `EDATE(${cell},${months})`;
  return `${range},">="&${cell},${range},"<"&${end}`;
}

const constant = (value: Scalar): string =>
  typeof value === "number" ? String(value) : `"${plainText(value).replaceAll('"', '""')}"`;

/** Order of the keys of a level: numbers, or texts as the language sorts them. */
function orderIn(language: Language): (a: Scalar, b: Scalar) => number {
  const { compare } = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
  return (a, b) =>
    typeof a === "number" && typeof b === "number" ? a - b : compare(plainText(a), plainText(b));
}

/** What a summary is made for, and how it speaks. */
interface Situation {
  source: PivotSource;
  language: Language;
  notes: Notes;
  where: string;
}

/** A column of the source as a level of the summary; its days are grouped by the period asked, else by month when they are many. */
function readLevel(
  wanted: unknown,
  asked: Period | null,
  { source, language, notes, where }: Situation,
): Level {
  const { table } = source;
  const column = findColumn(plainText(wanted), table.columns, `${where}: pivot`, notes);
  const values = source.values(column).filter((v) => v !== null && v !== "");
  const missing = rowsOf(table).length - values.length;
  if (missing > 0) notes.warn(`${where}: ${missing} row(s) without '${column}' are not counted`);
  const isPartial = missing > 0;
  const clock = source.clock(column);
  const days = source.isDate(column) && clock === null ? values.filter((v) => typeof v === "number") : [];
  if (days.length === 0) {
    // Texts that differ by case only are one group, as the formulas see them.
    const keys = [...new Map(values.map((v) => [typeof v === "string" ? v.toLowerCase() : v, v])).values()];
    keys.sort(orderIn(language));
    return { column, label: column, period: null, clock, isPartial, keys };
  }
  const [earliest, latest] = extentOf(days);
  const period = asked ?? (latest - earliest > DAYS_MOST ? "month" : "day");
  const [least, most] = [startOf(earliest, period), startOf(latest, period)];
  // Periods without any row appear too, so that a series has no hole.
  const keys: number[] = [];
  for (let at = least; at <= most && keys.length <= GROUPS_MAX; at = nextOf(at, period)) keys.push(at);
  const label = period === "day" ? column : PERIOD[period][isFrench(language) ? "fr" : "en"];
  return { column, label, period, isPartial, keys };
}

/** The rows, columns and formulas of the summary a request describes. */
export function shapePivot(
  given: Fields,
  source: PivotSource,
  language: Language,
  notes: Notes,
  where: string,
): PivotShape {
  const situation = { source, language, notes, where };
  const request = rename(given, PIVOT_FIELDS, notes, `${where}: pivot.`);
  const { table } = source;
  const asked = choose(request.period, PERIODS, notes, `${where}: period`);
  const level = (wanted: unknown): Level => readLevel(wanted, asked, situation);
  const levels = listOf(request.rows).slice(0, 3).map(level);
  if (levels.length === 0)
    throw new OfficeError(`${where}: pivot needs rows`, {
      code: "bad_pivot",
      fix: "rows = the column to group by",
      example: { from: table.name, rows: "Region", values: { Revenue: "sum" } },
    });
  const across = isEmpty(request.columns) ? null : level(listOf(request.columns)[0]);
  const measures = readMeasures(request.values, situation);
  const [first] = measures;

  const groups = groupsOf(levels, source);
  const isInOrder = levels.some((l) => l.period !== null || l.keys.every((k) => typeof k === "number"));
  const sort = choose(request.sort, SORTS, notes, `${where}: sort`) ?? (isInOrder ? "label" : "largest");
  const limit = Math.min(wholeNumber(request.top) ?? GROUPS_MAX, GROUPS_MAX);
  if (groups.length > limit && isEmpty(request.top))
    notes.warn(`${where}: ${groups.length} groups, only the first ${GROUPS_MAX} are kept`);
  const weight = weigh(levels, source, first);
  const ranked = groups.toSorted(
    (a, b) => ((weight.get(b.key) ?? 0) - (weight.get(a.key) ?? 0)) * (sort === "smallest" ? -1 : 1),
  );
  // The top months are those that weigh most, shown in their order.
  const kept = new Set((sort === "label" && isEmpty(request.top) ? groups : ranked).slice(0, limit));
  const shown = sort === "label" ? groups.filter((group) => kept.has(group)) : [...kept];

  const labels = distinctNames(
    levels.map((l) => l.label),
    "",
  );
  const shape: PivotShape = {
    records: { headers: labels, rows: shown.map((g) => g.values) },
    formulas: {},
    formats: {},
    totals: {},
    hasGaps: measures.some(
      ({ column, how }) =>
        column !== null &&
        how !== "sum" &&
        how !== "count" &&
        (levels.some(({ period }) => period !== null) ||
          source.values(column).some((value) => typeof value !== "number")),
    ),
  };
  const { formulas, formats, totals } = shape;
  const rowCriteria: string[] = [];
  for (const [i, own] of levels.entries()) {
    const label = labels[i] ?? "";
    if (own.period) formats[label] = PERIOD[own.period].format;
    else if (own.clock) formats[label] = own.clock;
    rowCriteria.push(criteria(table.name, own, `[${label}]`));
  }
  const compute = ({ column, how }: Value, extra: readonly string[]): string => {
    const all = [...rowCriteria, ...extra].join(",");
    if (column === null) return `=COUNTIFS(${all})`;
    const range = columnReference(table.name, column);
    const count = `COUNTIFS(${all},${range},"<>")`;
    if (how === "count") return `=${count}`;
    if (how === "average") return `=IFERROR(AVERAGEIFS(${range},${all}),"")`;
    const result = `${how.toUpperCase()}IFS(${range},${all})`;
    // Nothing is no least of 0.
    return how === "sum" ? `=${result}` : `=IF(${count}=0,"",${result})`;
  };
  /** The mean of the rows that are in a group. */
  const meanOf = (column: string): string => {
    const range = columnReference(table.name, column);
    const partial = levels.filter((level) => level.isPartial);
    // A text a formula leaves empty is not blank for "<>".
    const present = ({ keys }: Level): string => (keys.every((k) => typeof k === "string") ? "?*" : "<>");
    const grouped = partial
      .map((level) => `,${columnReference(table.name, level.column)},"${present(level)}"`)
      .join("");
    return grouped ? `=AVERAGEIFS(${range}${grouped})` : `=AVERAGE(${range})`;
  };
  if (across === null || first === undefined) {
    for (const value of measures) {
      const { column, how, label } = value;
      formulas[label] = compute(value, []);
      // The mean of the means is not the mean of the whole, which holds more than the first groups.
      const isMean = how === "average" && column !== null;
      const isCut = groups.length > limit;
      totals[label] = !isMean ? totalOf(how) : isCut ? "none" : meanOf(column);
    }
    return shape;
  }
  if (measures.length > 1)
    notes.warn(`${where}: with columns, only the first value (${first.label}) is shown`);
  if (across.keys.length > ACROSS_MAX)
    notes.warn(`${where}: ${across.keys.length} columns, only the first ${ACROSS_MAX} are kept`);
  const keys = across.keys.slice(0, ACROSS_MAX);
  const isMonthly = across.period !== "day" && across.period !== "week";
  const headers = keys.map((k) =>
    typeof k !== "number"
      ? toText(k ?? "")
      : across.clock
        ? writeByCode(k, across.clock)
        : across.period
          ? shortDay(k, language, isMonthly)
          : plainText(k),
  );
  const [total = "Total", ...names] = distinctNames([...labels, "Total", ...headers], across.label).slice(
    labels.length,
  );
  for (const [i, name] of names.entries())
    formulas[name] = compute(first, [criteria(table.name, across, constant(keys[i] ?? null))]);
  if (first.how === "sum" || first.how === "count")
    formulas[total] = `=SUM([${names[0] ?? ""}]:[${names.at(-1) ?? ""}])`;
  for (const name of Object.keys(formulas))
    totals[name] = first.how === "average" ? "none" : totalOf(first.how);
  return shape;
}

/** One of the values computed for each group. */
interface Value {
  label: string;
  /** Null for the number of rows. */
  column: string | null;
  how: Measure;
}
/** What adds up a measure: counts are summed. */
const totalOf = (how: Measure): Measure => (how === "count" ? "sum" : how);

/** The values to compute: "Revenue", ["Revenue", "Cost"] or {"Revenue": "sum", "Orders": "count"}. */
function readMeasures(given: unknown, { source, language, notes, where }: Situation): Value[] {
  const { table, isDate, clock, values } = source;
  const read = unwrapJson(given);
  const count = { label: isFrench(language) ? "Nombre" : "Count", column: null, how: "count" as const };
  if (isEmpty(read)) return [count];
  const pairs = isFields(read)
    ? Object.entries(read).flatMap(([c, how]) => listOf(how).map((h): [string, unknown] => [c, h]))
    : listOf(read).map((c): [string, unknown] => [plainText(c), "sum"]);
  return pairs.map(([name, asked]) => {
    const how = isEmpty(asked) ? "sum" : choose(asked, MEASURES, notes, `${where}: value`);
    if (how === null)
      throw new OfficeError(`${where}: '${plainText(asked)}' of '${name}' is not computed by a pivot`, {
        code: "bad_pivot",
        fix: `one of ${Object.keys(MEASURES).join(", ")}, or a column of formulas beside`,
      });
    const known = table.columns.some((c) => fold(c) === fold(name));
    if (how === "count" && !known) return { ...count, label: name };
    const column = findColumn(name, table.columns, `${where}: pivot`, notes);
    const isDay = isDate(column) && clock(column) === null;
    if (how !== "count" && (isDay || !values(column).some((v) => typeof v === "number")))
      throw new OfficeError(`${where}: '${column}' has no numbers to ${how}`, {
        code: "bad_pivot",
        fix: `columns of ${table.name}: ${table.columns.join(", ")}`,
      });
    const word = (isFrench(language) && FRENCH[how]) || how;
    return { label: how === "sum" ? column : `${column} (${word})`, column, how };
  });
}

interface Group {
  key: string;
  values: Scalar[];
}
const keyOf = (value: Scalar, { period }: Level): string =>
  period && typeof value === "number" ? String(startOf(value, period)) : plainText(value).toLowerCase();

/** The combinations of the levels that exist in the source; one level alone keeps all its keys. */
function groupsOf(levels: readonly Level[], source: PivotSource): Group[] {
  const [only] = levels;
  if (levels.length === 1 && only) return only.keys.map((k) => ({ key: keyOf(k, only), values: [k] }));
  const columns = levels.map((l) => source.values(l.column));
  const names = levels.map((l) => new Map(l.keys.map((k, place) => [keyOf(k, l), { k, place }])));
  const found = new Map<string, { group: Group; places: number[] }>();
  for (let row = 0; row < (columns[0]?.length ?? 0); row++) {
    const parts = levels.map((l, i) => keyOf(columns[i]?.[row] ?? null, l));
    const known = parts.map((p, i) => names[i]?.get(p));
    if (known.some((k) => k === undefined)) continue;
    const key = parts.join("\u0000");
    if (!found.has(key))
      found.set(key, {
        group: { key, values: known.map((k) => k?.k ?? null) },
        places: known.map((k) => k?.place ?? 0),
      });
  }
  return [...found.values()]
    .sort((a, b) => a.places.map((p, i) => p - (b.places[i] ?? 0)).find((d) => d !== 0) ?? 0)
    .map((f) => f.group);
}

/** Weight of each group, to rank them: what its first value gives, or its number of rows. */
function weigh(levels: readonly Level[], source: PivotSource, first: Value | undefined): Map<string, number> {
  const columns = levels.map((l) => source.values(l.column));
  const { column = null, how = "count" } = first ?? {};
  const values = column === null ? null : source.values(column);
  const read = new Map<string, number[]>();
  for (let row = 0; row < (columns[0]?.length ?? 0); row++) {
    const key = levels.map((l, i) => keyOf(columns[i]?.[row] ?? null, l)).join("\u0000");
    const value = values === null ? 1 : (values[row] ?? "");
    const number = how === "count" ? Number(value !== "") : value;
    const list = read.get(key) ?? [];
    if (typeof number === "number") list.push(number);
    read.set(key, list);
  }
  return new Map(
    Array.from(read, ([key, numbers]) => {
      const sum = numbers.reduce((a, b) => a + b, 0);
      const [least, most] = numbers.length > 0 ? extentOf(numbers) : [0, 0];
      return [key, { sum, count: sum, average: sum / numbers.length || 0, min: least, max: most }[how]];
    }),
  );
}
