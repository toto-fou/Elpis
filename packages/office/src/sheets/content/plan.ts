// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/plan.ts — the sheets of a new workbook as asked: their data read, their names settled, the place of each part known before anything is written. */
import { OfficeError } from "../../input/error";
import { isEmpty, isFields, isOff, plainText, rename, unwrapJson } from "../../input/fields";
import type { Aliases, Fields, Notes } from "../../input/fields";
import type { Language } from "../../text/language";
import type { DraftTable } from "./draft";
import { readChartRequest } from "./chart";
import { CHART_ROWS } from "./drawing";
import type { Records } from "../../input/records";
import { findColumn, isSameColumn } from "../formulas/table";

export const SHEET_FIELDS = {
  name: ["sheet", "nom", "feuille", "onglet", "tab"],
  title: ["titre", "heading"],
  note: ["subtitle", "sous_titre", "description", "comment"],
  data: ["rows", "lignes", "donnees", "values", "table", "content", "csv", "records"],
  source: ["file", "from", "fichier", "data_file", "source_file"],
  pivot: ["summary", "group_by", "tcd", "tableau_croise", "pivot_table", "synthese"],
  columns: ["colonnes", "fields", "select"],
  formulas: ["formules", "computed", "calculated", "computed_columns"],
  formats: ["format", "number_formats", "column_formats"],
  totals: ["total", "totaux", "sum_row", "total_row"],
  highlight: ["highlights", "conditional", "conditional_formatting", "mise_en_forme", "rules"],
  choices: ["validation", "validations", "listes", "lists", "dropdowns", "dropdown"],
  charts: ["chart", "graphiques", "graphique", "graphs"],
  kpis: ["kpi", "key_figures", "indicators", "indicateurs", "cards", "chiffres_cles"],
} satisfies Aliases;
const COLUMN_FIELDS = {
  name: ["header", "title", "label", "key", "nom", "titre"],
  format: ["number_format", "unit", "unite"],
  formula: ["formule", "expression"],
} satisfies Aliases;
const KPI_FIELDS = {
  label: ["name", "titre", "title", "nom", "libelle"],
  value: ["formula", "valeur", "formule", "figure"],
  format: ["unit", "unite", "number_format"],
  note: ["comment", "detail", "subtitle", "description"],
} satisfies Aliases;
const ROWS_WRITTEN_MAX = 100_000;
/** Cards side by side before a second row of them. */
const CARDS_ACROSS = 6;

/** Key figures, in rows of cards. */
export interface Cards {
  items: Fields[];
  across: number;
  noted: boolean;
  /** First row, and rows of each line of cards, the empty one after it included. */
  top: number;
  height: number;
}
export interface Plan {
  name: string;
  spec: Fields;
  records: Records | null;
  pivot: Fields | null;
  /** Totals a summary knows for its columns. */
  totals?: Readonly<Record<string, string>>;
  cards: Cards | null;
  charts: Fields[];
  /** Row of the header; formulas are written as if it were the first. */
  top: number;
  table: DraftTable | null;
}

export const listOf = (value: unknown): unknown[] => {
  const read = unwrapJson(value);
  return isEmpty(read) ? [] : Array.isArray(read) ? read : [read];
};
export const mapOf = (value: unknown): Fields => {
  const read = unwrapJson(value);
  return isFields(read) ? read : {};
};

/** The fields of a sheet; columns described one by one give it their names, formats and formulas. */
export function readSpec(given: Fields, notes: Notes, where: string): Fields {
  const spec = rename(given, SHEET_FIELDS, notes, `${where}.`);
  const columns = listOf(spec["columns"]).map((column) =>
    isFields(column) ? rename(column, COLUMN_FIELDS, notes, `${where}.columns.`) : { name: column },
  );
  const told = (part: "format" | "formula"): Fields =>
    Object.fromEntries(columns.flatMap((c) => (isEmpty(c[part]) ? [] : [[plainText(c["name"]), c[part]]])));
  return {
    ...spec,
    columns: columns.map((c) => plainText(c["name"])).filter(Boolean),
    formats: { ...told("format"), ...mapOf(spec["formats"]) },
    formulas: { ...told("formula"), ...mapOf(spec["formulas"]) },
  };
}

/** A name no other one has, whatever its case: `numbered` tells how a number is added to it. */
function freeName(base: string, taken: ReadonlySet<string>, numbered: (n: number) => string): string {
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = numbered(n);
  return name;
}

/** Characters of the name of a sheet, and of a column of a table. */
const NAME_MOST = 31;
const HEADER_MOST = 255;

/** A name Excel accepts for a sheet, different from the others. */
export function sheetName(given: string, taken: ReadonlySet<string>, notes: Notes, fallback: string): string {
  const base =
    given
      .replace(/[\\/?*[\]:]/gu, " ")
      .replace(/\s+/gu, " ")
      .replace(/^[\s']+|[\s']+$/gu, "")
      .slice(0, NAME_MOST)
      .replace(/[\s']+$/u, "") || fallback;
  // Excel keeps "History" for itself.
  const name = freeName(base, new Set([...taken, "history"]), (n) => {
    const number = ` (${n})`;
    return `${base.slice(0, NAME_MOST - number.length)}${number}`;
  });
  if (given && name !== given) notes.fix(`sheet '${given}' named '${name}'`);
  return name;
}

/** A name for the table of a sheet, usable in formulas. */
function tableName(sheet: string, taken: Set<string>): string {
  const word =
    sheet
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[^A-Za-z0-9]+/gu, "_")
      .replace(/^_+|_+$/gu, "") || "Table";
  const base = /^\d|^[A-Za-z]{1,3}\d+$|^(?:R\d*)?(?:C\d*)?$/iu.test(word) ? `T_${word}` : word;
  const name = freeName(base, taken, (n) => `${base}_${n}`);
  taken.add(name.toLowerCase());
  return name;
}

/** Headers without doubles or blanks. */
export function distinctNames(names: readonly string[], fallback: string): string[] {
  const seen = new Set<string>();
  return names.map((given, i) => {
    const base = given.replace(/\s+/gu, " ").trim().slice(0, HEADER_MOST) || `${fallback} ${i + 1}`;
    const name = freeName(base, seen, (n) => `${base.slice(0, HEADER_MOST - 6)} (${n})`);
    seen.add(name.toLowerCase());
    return name;
  });
}

/** Records with the columns asked, in their order, and distinct headers. */
function tidy(records: Records, spec: Fields, notes: Notes, where: string, fallback: string): Records {
  const headers = distinctNames(records.headers, fallback);
  const renamed = records.headers.flatMap((given, i) => {
    const name = headers[i] ?? "";
    if (given.replace(/\s+/gu, " ").trim() === name) return [];
    return [given.trim() ? `column ${i + 1} '${given}' is '${name}'` : `column ${i + 1} is '${name}'`];
  });
  if (renamed.length > 0)
    notes.fix(`${where}: two columns cannot have one name, nor none: ${renamed.join(", ")}`);
  const computed = Object.keys(mapOf(spec["formulas"]));
  const isGiven = (name: string): boolean =>
    headers.includes(name) || !computed.some((c) => isSameColumn(c, name));
  const asked = records.named ? [] : listOf(spec["columns"]).map(plainText);
  // A computed column keeps its place among the others: it has no values here.
  const places = asked.some(isGiven)
    ? asked.map((n) => (isGiven(n) ? headers.indexOf(findColumn(n, headers, where, notes)) : -1))
    : null;
  if (records.rows.length > ROWS_WRITTEN_MAX)
    notes.warn(`${where}: ${records.rows.length} rows, only the first ${ROWS_WRITTEN_MAX} are written`);
  const rows = records.rows.slice(0, ROWS_WRITTEN_MAX);
  if (places === null) return { ...records, headers, rows };
  const pick = <T>(list: readonly T[]): (T | undefined)[] => places.map((p) => list[p]);
  return {
    ...records,
    headers: pick(headers).map((h, i) => h ?? asked[i] ?? ""),
    rows: rows.map(pick),
    ...(records.codes ? { codes: pick(records.codes) } : {}),
  };
}

function planCards(spec: Fields, above: number, notes: Notes, where: string): Cards | null {
  const items = listOf(spec["kpis"]).flatMap((k) =>
    isFields(k) ? [rename(k, KPI_FIELDS, notes, `${where}: kpi.`)] : [],
  );
  if (items.length === 0) return null;
  const noted = items.some((k) => !isEmpty(k["note"]));
  const across = Math.ceil(items.length / Math.ceil(items.length / CARDS_ACROSS));
  return { items, across, noted, top: above + 1, height: noted ? 4 : 3 };
}

/** Names the workbook already uses, in lower case. */
interface TakenNames {
  sheets: Set<string>;
  tables: Set<string>;
}

/** Settles the name of each sheet and where its parts go; `data` holds the records each one gives. */
export function planSheets(
  specs: readonly Fields[],
  data: readonly (Records | null)[],
  { sheets: taken, tables }: TakenNames,
  language: Language,
  notes: Notes,
  example: unknown,
): Plan[] {
  const french = language.startsWith("fr");
  const [sheetWord, column] = french ? ["Feuille", "Colonne"] : ["Sheet", "Column"];
  const plans: Plan[] = [];
  for (const [i, spec] of specs.entries()) {
    const name = sheetName(plainText(spec["name"]), taken, notes, `${sheetWord}${i + 1}`);
    taken.add(name.toLowerCase());
    const where = `sheet '${name}'`;
    const found = data[i] ?? null;
    const records = found && tidy(found, spec, notes, where, column);
    const asked = unwrapJson(spec["pivot"]);
    if (records !== null && !isEmpty(asked))
      notes.warn(`${where}: the pivot is left out beside data: give it a sheet of its own, from = '${name}'`);
    const pivot = records === null && !isEmpty(asked) ? (isFields(asked) ? asked : { rows: asked }) : null;
    const charts = listOf(spec["charts"]).map((c) => readChartRequest(c, notes));
    const titles = (isEmpty(spec["title"]) ? 0 : 1) + (isEmpty(spec["note"]) ? 0 : 1);
    const above = titles > 0 ? titles + 1 : 0;
    const cards = planCards(spec, above, notes, where);
    if (records === null && pivot === null && cards === null && charts.length === 0)
      throw new OfficeError(`${where} is empty`, {
        code: "bad_data",
        fix: "give data, source, pivot, kpis or charts",
        example,
      });
    const top = above + (cards ? Math.ceil(cards.items.length / cards.across) * cards.height : 0) + 1;
    let table: DraftTable | null = null;
    if (records !== null || pivot !== null) {
      const added: string[] = [];
      for (const name of Object.keys(mapOf(spec["formulas"])))
        if (![...(records?.headers ?? []), ...added].some((h) => isSameColumn(h, name))) added.push(name);
      const wanted = unwrapJson(spec["totals"]);
      const isRefused = isOff(wanted) || /^(?:none|aucun|blank)$/iu.test(plainText(wanted).trim());
      const totals = isEmpty(wanted) ? pivot !== null : !isRefused;
      table = {
        name: tableName(name, tables),
        sheet: name,
        columns: [...(records?.headers ?? []), ...added],
        totals: totals && records?.rows.length !== 0,
        fields: [],
        filter: false,
        area: { top, left: 1, bottom: top + 1, right: 1 },
      };
      if (records) fitTable(table, records.rows.length);
    }
    plans.push({ name, spec, records, pivot, cards, charts, top, table });
  }
  return plans;
}

/** Whether a table holds on one page with the charts beside it. */
export const isOnePage = ({ area }: Pick<DraftTable, "area">): boolean => area.bottom <= 40;

/** Rows after which a printed page ends beside a short table: each has two charts. */
export const pageEnds = ({ top, charts }: Plan): number[] =>
  Array.from(
    { length: Math.ceil(charts.length / 2) - 1 },
    (_, i) => top - 1 + (i + 1) * 2 * (CHART_ROWS + 1),
  );

/** Rows from which a table gets filter buttons. */
const FILTERED = 12;

/** Gives a table the block its columns and rows take. */
export function fitTable(table: DraftTable, rows: number): void {
  const { top } = table.area;
  table.filter = rows >= FILTERED;
  table.area = {
    top,
    left: 1,
    bottom: top + Math.max(1, rows) + (table.totals ? 1 : 0),
    right: table.columns.length,
  };
}
