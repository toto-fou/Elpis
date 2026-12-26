// SPDX-License-Identifier: MIT
/** packages/office/src/charts/data.ts — a chart a model gives by its values, in any of the forms it writes them: an object, a table, lines "name: value". */
import { OfficeError } from "../input/error";
import { choose, flag, fold, isEmpty, isFields, plainText, rename, unwrapJson } from "../input/fields";
import type { Aliases, Fields, Named, Notes } from "../input/fields";
import { readRecords } from "../input/records";
import { labels } from "../text/language";
import type { Language } from "../text/language";
import { extentOf } from "../text/number";
import { readColumn } from "../text/quantity";
import type { Chart, ChartKind, ChartSeries } from "./chart";

export const CHART_TYPES = {
  bar: ["histogramme", "histogram", "barres", "barre", "barchart"],
  column: ["columns", "colonnes", "vertical_bar"],
  line: ["lines", "courbe", "courbes", "ligne", "trend"],
  area: ["aire", "aires"],
  pie: ["camembert", "secteurs"],
  donut: ["doughnut", "anneau", "ring"],
  scatter: ["nuage", "xy", "points"],
  radar: ["toile", "spider"],
} as const;
type ChartType = keyof typeof CHART_TYPES;

const FIELDS = {
  type: ["kind", "chart_type", "forme"],
  title: ["titre", "caption", "name"],
  unit: ["unite", "units"],
  x: ["categories", "category", "labels", "abscisse", "x_axis"],
  series: ["y", "values", "datasets", "valeurs", "serie", "ordonnee"],
  data: ["table", "rows", "tableau", "donnees"],
  stacked: ["stack", "empile"],
  horizontal: ["horizontale"],
  target: ["objectif", "goal", "reference", "threshold", "seuil"],
} satisfies Aliases;
type Asked = Named<keyof typeof FIELDS>;

const CHART_EXAMPLE = {
  type: "bar",
  title: "Budget",
  unit: "€",
  x: ["Works", "Furniture"],
  series: { Planned: [92000, 48000], Spent: [90500, 51000] },
};

const refuse = (where: string, why: string): OfficeError =>
  new OfficeError(`${where}: ${why}`, {
    code: "bad_chart",
    fix: "give the type, x (the names) and series (numbers, as many as names), or a table whose first column has the names",
    example: CHART_EXAMPLE,
  });

/** Parts a pie shows well. */
const PARTS_MOST = 8;
/** The form that suits these values: parts of a whole are never negative, bars show them. */
export function suitedType(
  type: ChartType,
  values: readonly (number | null)[],
  notes: Notes,
  where: string,
): ChartType {
  if (type !== "pie" && type !== "donut") return type;
  if (values.some((value) => (value ?? 0) < 0)) {
    notes.warn(`${where}: a ${type} cannot show negative values, it is drawn as bars`);
    return "bar";
  }
  if (values.length > PARTS_MOST)
    notes.warn(`${where}: ${values.length} parts in a ${type}: group the small ones, or take bars`);
  return type;
}

/** What a form says of how it is laid, "stacked", "horizontales": it is no part of its name. */
const LAID =
  /[\s_-]*(?:100\s*%?[\s_-]*)?(?:stacked|empil[eé]e?s?|horizonta(?:l(?:e?s?(?![a-z]))?|ux))[\s_-]*/giu;
/** The form a word asks for, bars when it is none; "stacked_bar" and "horizontal_bar" say more than a form. */
export function askedForm(
  { type: given, stacked, horizontal }: Pick<Asked, "type" | "stacked" | "horizontal">,
  notes: Notes,
  where: string,
): { type: ChartType; isStacked: boolean; isFlat: boolean } {
  const said = plainText(given);
  const word = said.replace(LAID, " ").trim().toLowerCase();
  return {
    type: choose(word, CHART_TYPES, notes, where) ?? "bar",
    isStacked: flag(stacked) || /stacked|empil[eé]/iu.test(said),
    isFlat: flag(horizontal) || /horizonta[lu]/iu.test(said),
  };
}

/** Warns when shares and other numbers are drawn on one axis. */
export const warnOfShares = (names: readonly string[], notes: Notes, where: string): void => {
  notes.warn(`${where}: ${names.join(", ")} in % beside other numbers: two charts read better`);
};

/** Whether a value describes a chart by itself. */
export const isChartData = (value: unknown): boolean => {
  const given = unwrapJson(value);
  // Several lines are values; a reference is one word.
  if (typeof given === "string") return /\n/u.test(given.trim());
  if (!isFields(given)) return false;
  const names = new Set(Object.keys(given).map(fold));
  const has = (field: "x" | "series" | "data"): boolean =>
    [field, ...FIELDS[field]].some((name) => names.has(name));
  return has("series") || has("data") || (names.has("type") && has("x"));
};

/** "bar", or "column": bars lie down when it is asked, or when their names are long and many. */
export function kindOf(type: ChartType, names: readonly string[], isFlat: boolean): ChartKind {
  if (type === "donut") return "doughnut";
  if (type !== "bar") return type;
  const isLong = names.length > 6 && names.reduce((sum, n) => sum + n.length, 0) / names.length > 13;
  return isFlat || isLong ? "bar" : "column";
}

const unquoted = (text: string): string => text.replace(/^(["'])(.*)\1$/u, "$2");

/** "[Works, Furniture]" as a list, "92000" as it is. */
function valueIn(text: string): unknown {
  const read = unwrapJson(text);
  const [, inside] = typeof read === "string" ? (/^\[(.*)\]$/u.exec(text) ?? []) : [];
  if (inside === undefined) return typeof read === "string" ? unquoted(read) : read;
  return inside.split(",").map((one) => unquoted(one.trim()));
}

/** What lines set in under one another say, "name: value" or "- item", from one on; stops at the first one less set in. */
function nested(lines: { space: number; text: string }[], from: number): { value: unknown; next: number } {
  const { space = 0, text = "" } = lines[from] ?? {};
  const list: unknown[] = [];
  const fields: Fields = {};
  const isList = text.startsWith("- ");
  let at = from;
  for (let line = lines[at]; line && line.space >= space; line = lines[at]) {
    if (isList !== line.text.startsWith("- ")) break;
    if (isList) {
      const own = { space: line.space + 2, text: line.text.slice(2).trim() };
      lines[at] = own;
      const isScalar = !/^[^:[{"']+:(?:\s|$)/u.test(own.text);
      const read = isScalar ? { value: valueIn(own.text), next: at + 1 } : nested(lines, at);
      list.push(read.value);
      at = read.next;
      continue;
    }
    const [, name, value = ""] = /^([^:]+?)\s*:\s*(.*)$/u.exec(line.text) ?? [];
    const under = lines[at + 1];
    const isOpen =
      under && (under.space > line.space || (under.space === line.space && under.text.startsWith("- ")));
    at += 1;
    if (name === undefined) continue;
    if (value || !isOpen) fields[unquoted(name)] = valueIn(value);
    else ({ value: fields[unquoted(name)], next: at } = nested(lines, at));
  }
  if (!isList) return { value: fields, next: at };
  // Points one by one, "- Q1: 10", are fields too.
  const isPoints = list.length > 0 && list.every((one) => isFields(one) && Object.keys(one).length === 1);
  return { value: isPoints ? Object.assign({}, ...(list as Fields[])) : list, next: at };
}

/** Lines "name: value", then a table; rows of plain CSV, which name nothing, are the data. */
function fieldsIn(text: string): Fields {
  const lines = text.split(/\r?\n/u).filter((line) => line.trim());
  const start = lines.findIndex((line) => line.includes("|"));
  const said = (start < 0 ? lines : lines.slice(0, start)).map((line) => ({
    space: line.search(/\S/u),
    text: line.trim(),
  }));
  if (!said.some((line) => line.text.includes(":")))
    return { data: start < 0 ? text : lines.slice(start).join("\n") };
  const fields: Fields = start < 0 ? {} : { data: lines.slice(start).join("\n") };
  for (let at = 0; at < said.length;) {
    const { value, next } = nested(said, at);
    if (isFields(value)) Object.assign(fields, value);
    at = Math.max(next, at + 1);
  }
  return fields;
}

const AIMS = new Set(["target", ...FIELDS.target].map(fold));
const KNOWN = new Set(Object.entries(FIELDS).flatMap(([name, others]) => [name, ...others].map(fold)));

/** The values said by their own names, "Q1: 10" or "Planned: [1, 2]", as the points or the series they are. */
function gathered(fields: Fields): Fields {
  const others = Object.entries(fields).filter(([name]) => !KNOWN.has(fold(name)));
  const names = Object.keys(fields).map(fold);
  const isSaid = (["series", "data"] as const).some((field) =>
    [field, ...FIELDS[field]].some((name) => names.includes(name)),
  );
  if (others.length === 0 || isSaid) return fields;
  const rest = Object.fromEntries(Object.entries(fields).filter(([name]) => KNOWN.has(fold(name))));
  const isMany = others.every(([, value]) => Array.isArray(value));
  return isMany
    ? { ...rest, series: Object.fromEntries(others) }
    : { ...rest, x: others.map(([name]) => name), series: others.map(([, value]) => value) };
}

/** Whether fields give one value to each name, "Q1: 10". */
const isPoints = (fields: Fields): boolean =>
  Object.values(fields).length > 0 &&
  Object.values(fields).every((value) => typeof unwrapJson(value) !== "object");

/** The names and the series of a chart, as they were given. */
function columnsOf(
  asked: Asked,
  where: string,
): { x: unknown[]; series: [name: string, values: unknown[]][] } {
  const given = unwrapJson(asked.series);
  const x = unwrapJson(asked.x);
  const data = unwrapJson(asked.data);
  if (isFields(data)) {
    if ("datasets" in data) return columnsOf({ x: data["labels"], series: data["datasets"] }, where);
    if (isPoints(data)) return { x: Object.keys(data), series: [["", Object.values(data)]] };
  }
  if (!isEmpty(data)) {
    const { headers, rows } = readRecords(asked.data, where);
    const at = typeof x === "string" ? headers.findIndex((h) => fold(h) === fold(x)) : 0;
    if (at < 0) throw refuse(where, `no column is named '${plainText(x)}'`);
    const wanted = isEmpty(given) || isFields(given) ? null : [given].flat().map(fold);
    const shown = headers.flatMap((name, i) =>
      i !== at && (wanted === null || wanted.includes(fold(name))) ? [i] : [],
    );
    return {
      x: rows.map((row) => row[at]),
      series: shown.map((i) => [headers[i] ?? "", rows.map((row) => row[i])]),
    };
  }
  const names = Array.isArray(x) ? x : [];
  if (isFields(given) && names.length === 0 && isPoints(given))
    return { x: Object.keys(given), series: [["", Object.values(given)]] };
  if (isFields(given) && !("values" in given || "data" in given))
    return {
      x: names,
      series: Object.entries(given).map(([name, values]) => [name, [unwrapJson(values)].flat()]),
    };
  const list = isFields(given) ? [given] : Array.isArray(given) ? (given as unknown[]) : [];
  if (list.length > 0 && list.every(isFields))
    return {
      x: names,
      series: list.map((one) => [
        plainText(one["name"] ?? one["label"] ?? one["title"]),
        [unwrapJson(one["values"] ?? one["data"])].flat(),
      ]),
    };
  const isMany = list.length > 0 && list.every(Array.isArray);
  return {
    x: names,
    series: isMany ? list.map((one) => ["", one as unknown[]]) : list.length > 0 ? [["", list]] : [],
  };
}

/** A line across the chart: a number, or its name and its value. */
function targetOf(
  given: unknown,
  count: number,
  read: (level: unknown) => number | null,
  language: Language,
): ChartSeries[] {
  const value = unwrapJson(given);
  const { name = "", value: level = value } = isFields(value) ? value : {};
  if (isEmpty(level)) return [];
  const number = read(level);
  if (number === null) throw refuse("target", `'${plainText(level)}' is not a number`);
  return [
    {
      name: plainText(name) || labels(language).target,
      role: "reference",
      values: Array.from({ length: count }, () => number),
    },
  ];
}

/** The unit a name ends with, "Output (kWh)", "Revenue (USD m)"; "(2025)", "(net)" and "(HT)" are none. */
const UNIT_SAID =
  /\(([^()\d]{0,3}[€$£¥%°²³/][^()]{0,3}|(?:Mio|Mrd|Mds|mln|mld|bn)\.?\s?[€$£]|[kKM]?(?:EUR|USD|GBP|CHF)(?:\s?(?:[km]|mn|bn))?|[kMG]|[kmc]?m[23]?|(?:[km]?g|[kM]?t)\s?(?:CO[2₂]\s?(?:eq?|éq)?)?|[mhc]?[lL]|h|min|s|ms|j|jours?|mois|ans|days?|hours?|months?|years?|pts|[kMGT]?Wh|[kMG]?W|[kMGT][oB]|ETP|FTE|pcs|unit[ée]?s)\)\s*$/u;

/** What the line beside a chart says of it: "Sales (k€)", or "In k€" when its title is that of the slide; "In line with the plan" is a title. */
export function saidBeside(line: string, language: Language): { title: string; unit: string } {
  const start = `${labels(language).in} `;
  const named = line.startsWith(start) ? line.slice(start.length).trim() : "";
  if (
    UNIT_SAID.test(`(${named})`) ||
    /^(?:%(?: [^\s,;:]+){0,5}|(?!\d+$)\S+(?: (?:de |d'|of |von )?\S+)?)$/u.test(named)
  )
    return { title: "", unit: named };
  const [whole = "", unit = ""] = UNIT_SAID.exec(line) ?? [];
  return { title: line.slice(0, line.length - whole.length).trim(), unit };
}

/** Reads a chart given by its values; `beside`: what is said apart from them, or is there already: the type, the title, the unit, the target. */
export function readChartData(
  given: unknown,
  language: Language,
  notes: Notes,
  where: string,
  beside: Fields = {},
): { form: "chart"; title: string; unit: string; chart: Chart; isTyped: boolean } {
  const raw = unwrapJson(given);
  const fields = gathered(isFields(raw) ? raw : typeof raw === "string" ? fieldsIn(raw) : { data: raw });
  const own = rename(fields, FIELDS, notes, `${where}: `);
  const asked: Asked = {
    ...own,
    type: own.type ?? beside["type"],
    title: own.title ?? beside["title"],
  };
  const read = columnsOf(asked, where);
  // The target line of a chart stays, unless another is given or its values are among the series.
  const names = read.series.map(([name]) => fold(name));
  const { target } = beside;
  const isOther =
    isFields(target) && !names.includes(fold(target["name"])) && (names.length === 1 || !names.includes(""));
  const aim = unwrapJson(!("target" in own) && isOther ? target : asked.target);
  // A series may be called "Target".
  if (Array.isArray(aim)) read.series.push([Object.keys(fields).find((n) => AIMS.has(fold(n))) ?? "", aim]);
  const texts = read.x.map((name) => plainText(name).trim());
  if (read.series.length === 0 || texts.length === 0) throw refuse(where, "the chart has no values");
  const { type, isStacked, isFlat } = askedForm(asked, notes, `${where}: chart type`);
  const isRound = type === "pie" || type === "donut";
  if (isRound && read.series.length > 1)
    notes.warn(`${where}: a ${type} shows one series: '${read.series[0]?.[0] ?? ""}' is kept`);
  const units = new Set<string>();
  const shares = new Set<string>();
  const numbersOf = (name: string, values: readonly unknown[]): (number | null)[] => {
    const column = readColumn(name, values, language);
    const numbers = values.map((value) => {
      const number = column.read(value);
      return typeof number === "number" ? number : null;
    });
    if (
      numbers.every((n) => n === null) ||
      (["text", "clock"].includes(column.kind) && values.some((v) => !isEmpty(v)))
    )
      throw refuse(where, `the values of '${name}' are not numbers`);
    if (column.kind === "percent") shares.add(name);
    const [, sign = ""] = /"\s*([^"]+)"/u.exec(column.code.replaceAll("\u00a0", " ")) ?? [];
    units.add(sign.trim());
    return numbers;
  };
  const placesOf = (values: readonly unknown[]): number[] =>
    numbersOf("x", values).map((n, i) => {
      if (n === null) throw refuse(where, `x: '${plainText(values[i])}' is not a number`);
      return n;
    });
  const title = plainText(asked.title).trim();
  const isAlone = isRound || read.series.length === 1;
  const shown = (isRound ? read.series.slice(0, 1) : read.series).map(([name, values]): ChartSeries => {
    if (values.length !== texts.length)
      throw refuse(where, `'${name}' has ${values.length} values for ${texts.length} names`);
    return {
      name: name || (isAlone ? title : ""),
      values: numbersOf(name, values),
      ...(type === "scatter" ? { xs: placesOf(read.x) } : {}),
    };
  });
  const isShare = shares.size > 0 && shares.size === shown.length;
  if (shares.size > 0 && !isShare) {
    warnOfShares([...shares], notes, where);
    for (const one of shown) if (shares.has(one.name)) one.values = one.values.map((n) => n && n * 100);
  }
  const level = (value: unknown): number | null => {
    const column = readColumn("target", [value], language);
    const number = column.read(value);
    if (typeof number !== "number") return null;
    if (column.kind === "percent") return isShare ? number : number * 100;
    // "10" beside 12 % is 10 %, as 0.1 is: the nearest of what is drawn.
    const [, most] = extentOf(shown.flatMap((one) => one.values));
    const apart = (level: number): number => Math.abs(Math.log(Math.abs(level / most)));
    return isShare && apart(number / 100) < apart(number) ? number / 100 : number;
  };
  const [only] = shown.length === 1 ? shown : [];
  const [, said = ""] = UNIT_SAID.exec(only?.name ?? "") ?? [];
  const [found = ""] = units.size === 1 ? units : [];
  // What the values say is truer than what is beside them.
  const near = isShare ? "" : found || said || plainText(beside["unit"]).trim();
  const unit = plainText(own.unit).trim() || near;
  const suited = suitedType(type, shown[0]?.values ?? [], notes, where);
  const kind = kindOf(suited, texts, isFlat);
  const isLevel = kind === "column" || kind === "line";
  if (!isEmpty(aim) && !Array.isArray(aim) && !isLevel)
    notes.warn(`${where}: a target line is drawn on columns or lines only: it is left out`);
  const canStack = kind === "column" || kind === "bar" || kind === "area";
  return {
    form: "chart",
    title,
    unit,
    isTyped: !isEmpty(own.type) || suited !== type,
    chart: {
      kind,
      title,
      unit: isShare ? "" : unit,
      ...(isShare ? { share: true } : {}),
      categories: type === "scatter" ? [] : texts,
      ...(isStacked && canStack ? { stack: "stacked" as const } : {}),
      ...(type === "scatter"
        ? { axes: { x: typeof asked.x === "string" ? asked.x : "", y: only?.name ?? "" } }
        : {}),
      series: [
        ...shown,
        ...(isLevel ? (Array.isArray(aim) ? [] : targetOf(aim, texts.length, level, language)) : []),
      ],
    },
  };
}
