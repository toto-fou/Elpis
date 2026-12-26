// SPDX-License-Identifier: MIT
/** packages/office/src/input/records.ts — a table a model sends, whatever its form: records, rows, columns, CSV, Markdown. */
import { OfficeError } from "./error";
import { fold, isEmpty, isFields, plainText, unwrapJson } from "./fields";
import type { Fields } from "./fields";

export interface Records {
  headers: string[];
  rows: unknown[][];
  /** Its headers are the names asked for: there is nothing to choose among them. */
  named?: boolean;
  /** Values read from a file: a text that looks like a formula stays a text. */
  literal?: boolean;
  /** Format codes of the columns, when the source has them. */
  codes?: (string | undefined)[];
}

/** Texts between separators, quotes respected (RFC 4180). */
export function parseCsv(text: string, separator?: string): string[][] {
  const source = text.replace(/^\ufeff/u, "").replace(/^sep=(.)\r?\n/iu, "");
  const mark = separator ?? likelySeparator(source);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source.charAt(i);
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source.charAt(i + 1) === '"') cell += source.charAt(++i);
      else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === mark || c === "\n" || c === "\r") {
      row.push(cell);
      cell = "";
      if (c === mark) continue;
      if (c === "\r" && source.charAt(i + 1) === "\n") i += 1;
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell || row.length > 0) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/** The separator that cuts the first lines most evenly. */
function likelySeparator(text: string): string {
  const lines = text
    .split(/\r?\n/u, 12)
    .filter(Boolean)
    .map((l) => l.replace(/"[^"]*"/gu, ""));
  const score = (mark: string): number => {
    const counts = lines.map((l) => l.split(mark).length - 1);
    const least = Math.min(...counts);
    return least > 0 ? least + (counts.every((n) => n === least) ? 100 : 0) : 0;
  };
  return [";", "\t", ",", "|"].reduce((best, mark) => (score(mark) > score(best) ? mark : best), ";");
}

/** Bytes of a text file, in UTF-8 or the Western encoding of older tools. */
export function decodeText(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  try {
    return new TextDecoder(utf16 ? "utf-16le" : "utf-8", { fatal: true }).decode(bytes);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function markdownTable(text: string): string[][] | null {
  const lines = text.trim().split(/\r?\n/u);
  const isRuled = /^\s*\|?(?:\s*:?-+:?\s*\|)*\s*(?::?-+:?\s*)?$/u.test(lines[1] ?? "");
  if (!isRuled || !lines[0]?.includes("|")) return null;
  const cut = (line: string): string[] =>
    line
      .trim()
      .replace(/^\||\|$/gu, "")
      .split(/(?<!\\)\|/u)
      .map((c) => c.trim().replaceAll("\\|", "|"));
  return [
    cut(lines[0] ?? ""),
    ...lines
      .slice(2)
      .filter((l) => l.trim())
      .map(cut),
  ];
}

const isRowList = (value: unknown): value is unknown[][] =>
  Array.isArray(value) && value.length > 0 && value.every(Array.isArray);

const isYear = (value: unknown): boolean => /^(?:19|20)\d{2}$/u.test(plainText(value).trim());

/** Whether the first of these rows names the columns: with texts, or years when what is below is something else; the corner may be empty. */
function isTitled([first = [], ...rest]: readonly unknown[][]): boolean {
  const isName = (value: unknown, column: number): boolean =>
    isYear(value)
      ? !rest.every((row) => isYear(row[column]))
      : typeof value === "string" && !/^\s*$|^=|^[\d\s.,:/%€$£+-]+$/u.test(value);
  return (
    first.some((value, i) => !isYear(value) && isName(value, i)) &&
    first.every((value, i) => isName(value, i) || (i === 0 && first.length > 1 && isEmpty(value)))
  );
}

/** Rows whose first one is the header when it reads as one, some of the `names` asked for among them; these name the columns otherwise. In a file, a header may stand alone. */
export function withHeader(
  rows: readonly unknown[][],
  names: readonly string[] = [],
  isFile = false,
): Records {
  const [first = [], ...rest] = rows;
  const width = rows.reduce((most, r) => Math.max(most, r.length), names.length);
  const said = new Set(first.map((c) => fold(plainText(c))));
  const isHeader =
    (isFile || rest.length > 0) &&
    isTitled(rows) &&
    (names.length === 0 || names.some((name) => said.has(fold(name))));
  const headers: readonly unknown[] = isHeader ? first : names;
  return {
    headers: Array.from({ length: width }, (_, i) => plainText(headers[i]).trim()),
    rows: isHeader ? rest : [...rows],
    ...(!isHeader && names.length > 0 ? { named: true } : {}),
  };
}

/** What data written {columns: […], rows: […]} calls its parts. */
const TITLES = ["columns", "headers", "header", "fields", "colonnes", "entetes"];
const ROWS = ["rows", "data", "values", "records", "lignes", "donnees"];

/** Rows kept apart from their headers; null when the value is not made so. */
function apart(value: Fields, where: string): Records | null {
  const part = (names: readonly string[]): unknown =>
    Object.entries(value).find(([name]) => names.includes(fold(name)))?.[1];
  const [titles, rows] = [part(TITLES), part(ROWS)];
  const headers = Array.isArray(titles)
    ? titles.map((t: unknown) =>
        isFields(t) ? plainText(t["name"] ?? t["title"] ?? t["label"]) : plainText(t),
      )
    : null;
  if (isRowList(rows)) return withHeader(rows, headers ?? []);
  if (headers !== null && Array.isArray(rows) && rows.length === 0) return { headers, rows: [] };
  if (!Array.isArray(rows) || rows.length === 0 || !rows.every(isFields)) return null;
  const read = readRecords(rows, where);
  if (headers === null) return read;
  const keys = read.headers.map(fold);
  const named = headers.map((h) => keys.indexOf(fold(h)));
  // Titles that are none of the keys are those of the columns in their order.
  if (named.every((p) => p < 0) && headers.length === keys.length) return { headers, rows: read.rows };
  const others = keys.flatMap((_, p) => (named.includes(p) ? [] : [p]));
  const places = [...named, ...others];
  return {
    headers: [...headers, ...others.map((p) => read.headers[p] ?? "")],
    rows: read.rows.map((row) => places.map((p) => row[p])),
  };
}

/** The names of records in their order; JavaScript puts first those that are whole numbers, years most often: they go after the words. */
const inOrder = (names: Iterable<string>): string[] =>
  [...new Set(names)].sort((a, b) => Number(/^\d+$/u.test(a)) - Number(/^\d+$/u.test(b)));

/** A record whose parts are records too, as one: {contact: {name}} gives "contact.name"; a list of plain values is one text. */
const flat = (record: Fields): Fields => {
  const out: Fields = {};
  for (const [name, value] of Object.entries(record)) {
    const parts = isFields(value) && !isEmpty(value) ? Object.entries(flat(value)) : [];
    for (const [under, one] of parts) {
      const full = `${name}.${under}`;
      // The record may have this name too.
      out[Object.hasOwn(record, full) ? `${full} (2)` : full] = one;
    }
    if (parts.length === 0) out[name] = isPlainList(value) ? value.map(plainText).join(", ") : value;
  }
  return out;
};
const isPlainList = (value: unknown): value is unknown[] =>
  Array.isArray(value) && value.every((v) => v === null || typeof v !== "object");

/** Rows and headers of the data given; `names` are those asked for its columns, "" stands for a missing one. */
export function readRecords(given: unknown, where: string, names: readonly string[] = []): Records {
  const value = unwrapJson(given);
  if (typeof value === "string") {
    const rows = markdownTable(value) ?? parseCsv(value);
    if (rows.length > 0) return withHeader(rows, names);
  }
  if (isRowList(value)) return withHeader(value, names);
  if (Array.isArray(value) && value.length > 0) {
    const records = value.map((v: unknown) => (isFields(v) ? flat(v) : { "": v }));
    const headers = inOrder(records.flatMap((r) => Object.keys(r)));
    return { headers, rows: records.map((r) => headers.map((h) => r[h])) };
  }
  if (isFields(value)) {
    const read = apart(value, where);
    if (read) return read;
    const headers = inOrder(Object.keys(value));
    const columns = headers.map((name) => value[name]);
    if (columns.length > 0 && columns.every(Array.isArray)) {
      return {
        headers,
        rows: Array.from({ length: columns.reduce((most, c) => Math.max(most, c.length), 0) }, (_, i) =>
          columns.map((c) => c[i]),
        ),
      };
    }
  }
  throw new OfficeError(`${where}: no readable rows`, {
    code: "bad_data",
    fix: "data = a list of records, a list of rows whose first one is the header, or CSV text; or source = a .csv, .json or .xlsx file of the workspace",
    example: {
      name: "Sales",
      data: [
        { month: "Jan", revenue: 1200 },
        { month: "Feb", revenue: 1350 },
      ],
    },
  });
}
