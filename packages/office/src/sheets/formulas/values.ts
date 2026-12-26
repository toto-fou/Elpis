// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/values.ts — what cells hold while formulas are computed, converted as Excel does. */
import { readTruth } from "../../text/quantity";
import { DAY, EPOCH } from "./days";
import type { Formula } from "./formula";
import { UnreadFormula } from "./tree";

/** An error of Excel (#DIV/0!, #N/A…): thrown while computing, kept as the value of the cell. */
export class CellError extends Error {
  override name = "CellError";
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code.toUpperCase();
  }
}

const errors = new Map<string, CellError>();
/** The error of a code: the same object each time, for a column may hold thousands. */
export function cellError(code: string): CellError {
  const error = errors.get(code) ?? new CellError(code);
  errors.set(code, error);
  return error;
}

export type Scalar = number | string | boolean | null | CellError;
/** What a cell holds. */
export type Content = Scalar | Formula;

export const VALUE = "#VALUE!";
export const DIVISION = "#DIV/0!";
export const NUMBER = "#NUM!";
export const MISSING = "#N/A";

const NUMERIC = /^\s*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*%?\s*$/u;
const MOMENT = /^\s*(?:(\d{4})-(\d\d?)-(\d\d?))?(?:(?:^|[T ])\s*(\d\d?):(\d\d)(?::(\d\d))?)?\s*$/u;
/** Digits with the signs of an amount, a date or a time: what it is worth depends on the settings of Excel. */
const LOCAL =
  /^\s*[-+(]?\s*[$€£¥]?\s*\d[\d\s.,:/-]*(?:[$€£¥%)]|[ap]m)?\s*$|^\s*(?:\d\d?[\s-]+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s-]+\d/iu;
const isLocal = (text: string): boolean => numberIn(text) === null && LOCAL.test(text);
const localText = (text: string): UnreadFormula =>
  new UnreadFormula(`'${text}' depends on the settings of Excel`);

/** A day of the year 1900 or later as Excel counts it; null when it does not exist. */
function dayNumber(year: number, month: number, day: number): number | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const isReal = year >= 1900 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isReal ? (date.getTime() - EPOCH) / DAY : null;
}

/** The number a text is, a date or a time in ISO form included; null when it is none. */
export function numberIn(text: string): number | null {
  const first = text.charCodeAt(0);
  // Letters begin most texts: no need to look further.
  if (first > 57 || text === "") return null;
  if (NUMERIC.test(text)) return text.includes("%") ? parseFloat(text) / 100 : Number(text);
  const [, year, month, date, hour, minute = 0, second = 0] = MOMENT.exec(text) ?? [];
  const day = year === undefined ? 0 : dayNumber(Number(year), Number(month), Number(date));
  if (day === null || (year ?? hour) === undefined || Number(hour ?? 0) > 23 || Number(minute) > 59)
    return null;
  return day + (Number(hour ?? 0) * 3600 + Number(minute) * 60 + Number(second)) / 86_400;
}

export function toNumber(value: Scalar): number {
  if (typeof value === "number") return value;
  if (value instanceof CellError) throw value;
  if (typeof value !== "string") return Number(value);
  const read = numberIn(value);
  if (read === null && isLocal(value)) throw localText(value);
  if (read === null) throw cellError(VALUE);
  return read;
}

export function toText(value: Scalar): string {
  if (value instanceof CellError) throw value;
  if (value === null) return "";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return typeof value === "number" ? String(Number(value.toPrecision(15))) : value;
}

export function toTruth(value: Scalar): boolean {
  if (value instanceof CellError) throw value;
  if (typeof value !== "string") return Boolean(value);
  if (/^(?:true|false)$/iu.test(value)) return value.toLowerCase() === "true";
  throw cellError(VALUE);
}

/** Two numbers that only the last binary digits set apart are the same one for Excel. */
const CLOSE = 2 ** -48;
const distance = (a: number, b: number): number => {
  const gap = a - b;
  return Math.abs(gap) < Math.abs(a) * CLOSE ? 0 : gap;
};

const PLAIN = /^[\0-\x7f]*$/u;
const collator = new Intl.Collator("en", { sensitivity: "accent" });
/** Order of two texts whatever their case, "É" among the "E". */
function compareTexts(a: string, b: string): number {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  if (x === y) return 0;
  return ((!PLAIN.test(x) || !PLAIN.test(y)) && collator.compare(x, y)) || (x < y ? -1 : 1);
}

/** Order of two values as Excel sorts them: numbers, then texts, then booleans. */
export function compare(a: Scalar, b: Scalar): number {
  if (a instanceof CellError) throw a;
  if (b instanceof CellError) throw b;
  const blank = (other: Scalar): Scalar =>
    typeof other === "string" ? "" : typeof other === "boolean" ? false : 0;
  const [left, right] = [a ?? blank(b), b ?? blank(a)];
  const rank = (v: Scalar): number => (typeof v === "boolean" ? 2 : typeof v === "string" ? 1 : 0);
  if (rank(left) !== rank(right)) return rank(left) - rank(right);
  if (typeof left === "string" && typeof right === "string") return compareTexts(left, right);
  return distance(Number(left), Number(right));
}

/** What each comparison asks of the order of two values. */
const COMPARISONS: Readonly<Record<string, (order: number) => boolean>> = {
  "=": (order) => order === 0,
  "<>": (order) => order !== 0,
  "<": (order) => order < 0,
  ">": (order) => order > 0,
  "<=": (order) => order <= 0,
  ">=": (order) => order >= 0,
};
const ARITHMETIC: Readonly<Record<string, (x: number, y: number) => number>> = {
  "+": (x, y) => distance(x, -y),
  "-": distance,
  "*": (x, y) => x * y,
  "/": (x, y) => x / y,
  "^": (x, y) => x ** y,
};
/** One operation of a formula on two values. */
export function operate(operator: string, a: Scalar, b: Scalar): Scalar {
  if (operator === "&") return toText(a) + toText(b);
  const compares = COMPARISONS[operator];
  if (compares) return compares(compare(a, b));
  const [x, y] = [toNumber(a), toNumber(b)];
  if (operator === "/" && y === 0) throw cellError(DIVISION);
  if (operator === "^" && x === 0 && y === 0) throw cellError(NUMBER);
  const result = ARITHMETIC[operator]?.(x, y) ?? NaN;
  if (!Number.isFinite(result)) throw cellError(x === 0 ? DIVISION : NUMBER);
  return result;
}

/** Numbers between two values; an open end leaves its value out. */
export interface Bounds {
  least: number;
  most: number;
  isOpenLow: boolean;
  isOpenHigh: boolean;
}
/** The test a criterion of COUNTIF, SUMIFS… describes: ">=10", "<>done", "Par*", 3. */
export interface Criterion {
  test: (cell: Scalar) => boolean;
  /** The one value it accepts, or the numbers, when its rows can be found without reading them all. */
  key?: number | string;
  bounds?: Bounds;
}

export function criterion(value: Scalar): Criterion {
  if (value instanceof CellError) return { test: () => false };
  const [, operator = "", rest = ""] = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/u.exec(toText(value ?? 0)) ?? [];
  const isEqual = operator === "" || operator === "=";
  // A number given as one keeps all its digits.
  const wanted: Scalar =
    (typeof value === "number" ? value : numberIn(rest)) ??
    (/^(?:true|false)$/iu.test(rest) ? toTruth(rest) : rest);
  if (typeof wanted === "string") {
    const isUnsure = isLocal(wanted);
    const isText = (cell: Scalar): cell is string => {
      if (isUnsure && typeof cell === "number") throw localText(wanted);
      return typeof cell === "string";
    };
    if (!isEqual && operator !== "<>")
      return { test: (cell) => isText(cell) && toTruth(operate(operator, cell, wanted)) };
    const matches = wildcard(wanted);
    // "VRAI" finds what is true too, as in a French Excel.
    const truth = readTruth(wanted) ?? undefined;
    const same = (cell: Scalar): boolean =>
      wanted === "" ? cell === null || cell === "" : cell === truth || (isText(cell) && matches.test(cell));
    // A formula that gives "" does not leave its cell empty.
    if (operator === "<>") return { test: (cell) => (wanted === "" ? cell !== null : !same(cell)) };
    const isKey = wanted !== "" && truth === undefined && !isUnsure && !/[*?~]/u.test(wanted);
    return { test: same, ...(isKey ? { key: wanted.toLowerCase() } : {}) };
  }
  const test = (cell: Scalar): boolean => {
    if (cell === null || cell instanceof CellError) return operator === "<>";
    const read = typeof cell === "string" ? (numberIn(cell) ?? cell) : cell;
    if (typeof read !== typeof wanted) return operator === "<>";
    if (!isEqual && operator !== "<>" && typeof cell === "string")
      throw new UnreadFormula("compares a text made of digits with a number");
    return toTruth(operate(operator || "=", read, wanted));
  };
  if (typeof wanted !== "number" || operator === "<>") return { test };
  if (isEqual) return { test, key: wanted };
  const isLeast = operator.startsWith(">");
  const isOpen = operator.length === 1;
  return {
    test,
    bounds: {
      least: isLeast ? wanted : -Infinity,
      most: isLeast ? Infinity : wanted,
      isOpenLow: isLeast && isOpen,
      isOpenHigh: !isLeast && isOpen,
    },
  };
}

/** A text with "*" and "?" as an expression that matches it whole. */
export const wildcard = (pattern: string): RegExp =>
  new RegExp(
    `^${pattern
      .replace(/[\\^$.|+()[\]{}/]/gu, String.raw`\$&`)
      .replace(/~([*?~])|([*?])/gu, (_, plain?: string, joker?: string) =>
        plain ? `[${plain}]` : joker === "*" ? "[\\s\\S]*" : "[\\s\\S]",
      )}$`,
    "iu",
  );
