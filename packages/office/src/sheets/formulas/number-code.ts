// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/number-code.ts — the format codes of cells: whether they show a date or a share, and a number written by one. */
import type { Language } from "../../text/language";
import { dateFormat, numberFormat } from "../../text/number";
import { groupSign, isMonthFirst, readDate, readQuantity, readTime } from "../../text/quantity";
import { EPOCH } from "./days";
import { CellError } from "./values";
import type { Scalar } from "./values";

/** Codes Excel does not store, by their number. */
export const BUILT_IN_CODES: Readonly<Record<number, string>> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "mm-dd-yy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

/** A code without its literal texts, locale tags and colours. */
const bare = (code: string): string => code.replace(/"[^"]*"|\\.|_.|\*.|\[(?!h|m|s)[^\]]*\]/giu, "");

export const showsDate = (code: string): boolean =>
  /[dyhs]|m/iu.test((bare(code).split(";")[0] ?? "").replace(/general|e[+-]/giu, ""));
/** Whether a code shows a time without its day. */
export const showsClock = (code: string): boolean =>
  /[hs]/iu.test(bare(code)) && !/[dy]|general/iu.test(bare(code));
/** Days from which a time is that of a date, not how long something takes. */
const MOMENTS = 10_000;
/** The code of times that go on after 24 hours; any other code as it is. */
export const lasting = (code: string): string =>
  showsClock(code)
    ? code.replace(/"[^"]*"|\\.|\[[^\]]*\]|\s*am\/pm|h+/giu, (sign) =>
        /^h/iu.test(sign) ? "[h]" : /am\/pm$/iu.test(sign) ? "" : sign,
      )
    : code;
/** The same when the longest time is of so many days: those of a date keep their code. */
export const lastingOver = (code: string, days: number): string =>
  days >= 1 && days < MOMENTS ? lasting(code) : code;
export const showsShare = (code: string): boolean => bare(code).includes("%");

/** Whether a code writes the month before the day; null when it does not tell: a month in letters, or two of those built in, which follow the machine. */
export function writesMonthFirst(code: string): boolean | null {
  const plain = bare(code);
  if (code === BUILT_IN_CODES[14] || code === BUILT_IN_CODES[22] || /mmm/iu.test(plain)) return null;
  if (/(?<!d)dd?[^a-z]+m/iu.test(plain)) return false;
  return /(?<![my][^a-z]*)m+[^a-z]+d/iu.test(plain) ? true : null;
}

/** What a text says as the cells of a code hold it: a day in the order they show, a time, 0.1 for "10" among shares, which `told` is given; null when it is no number. */
export function readLimit(
  text: string,
  code: string,
  language: Language,
  told: (note: string) => void,
  most?: number,
): number | null {
  if (showsClock(code)) return readTime(text);
  if (showsDate(code)) return readDate(text, writesMonthFirst(code) ?? isMonthFirst(language));
  const value = readQuantity(text, groupSign([text], language))?.value ?? null;
  return value === null || text.includes("%") ? value : asPart(value, code, told, most);
}

/** A share as it is written: 0.012 is "1.2 %". */
export const writeShare = (value: number): string => `${Number((value * 100).toPrecision(12))} %`;

/** A plain number for a cell that shows a share: 12 is 12 %, 0.12 too; up to `most`, it is one of the whole. */
export function asPart(value: number, code: string, told: (note: string) => void, most = 2): number {
  const size = Math.abs(value);
  if (!showsShare(code) || size <= 1) return value;
  const part = size > most ? value / 100 : value;
  told(`${value} read as ${writeShare(part)}`);
  return part;
}

/** The same code with the decimals `placesOf` gives for its own; its texts, its locale and its exponent stay. */
export const withPlaces = (code: string, placesOf: (own: number) => number): string =>
  code.replace(
    /"[^"]*"|\\.|\[[^\]]*\]|(?<![\d.])0(?:\.(0+))?E[+-]?0+|(?<![\d.])0(?:\.(0+))?(?![\d.])/giu,
    (part: string, _scientific?: string, own = "") => {
      if (!/^0(?:\.0+)?$/u.test(part)) return part;
      const places = placesOf(own.length);
      return places > 0 ? `0.${"0".repeat(places)}` : "0";
    },
  );

/** Whether a code shows an amount or a count: what adds up. */
export const isAmount = (code: string): boolean =>
  !["", "0", "@"].includes(code) && !showsDate(code) && !showsShare(code);

/** Whether a number is a day Excel shows, up to the end of 9999. */
export const isDay = (serial: number): boolean => serial >= 0 && serial < 2_958_466;

/** A day number as an ISO date, with its time when it has one. */
function isoDate(serial: number): string {
  if (serial < 1) return new Date(Math.round(serial * 86_400) * 1000).toISOString().slice(11, 19);
  const text = new Date(EPOCH + Math.round(serial * 86_400) * 1000).toISOString();
  return Number.isInteger(serial) ? text.slice(0, 10) : text.slice(0, 19);
}

/** A value as the model should read it: a date in ISO form, a share with its sign, an error by its name. */
export function shownValue(value: Scalar | undefined, code: string): number | string | boolean | null {
  if (value === undefined || value === "") return null;
  if (value instanceof CellError) return value.code;
  if (typeof value !== "number") return value;
  if (value >= 1 && value < MOMENTS && showsClock(code)) return writeDate(value, code);
  if (showsDate(code) && isDay(value)) return isoDate(value);
  // The digits Excel keeps.
  return showsShare(code) ? `${Number((value * 100).toPrecision(6))} %` : Number(value.toPrecision(15));
}

const DATE_PARTS =
  /"([^"]*)"|\\(.)|\[(h+|m+|s+)\]|am\/pm|yyyy|yy|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s/giu;

/** The part of a code that writes a number: for those above 0, below, and 0. */
function sectionOf(value: number, code: string): string {
  const [positive = "", negative, zero] = code.split(";");
  return value < 0 ? (negative ?? positive) : value === 0 ? (zero ?? positive) : positive;
}
const DIGITS = /[#0?][#0?,]*(?:\.([#0?]*))?(,*)/u;

/** Whether `writeByCode` gives what Excel writes: fractions, exponents, conditions and codes of other languages are its own. */
export function isWritten(value: number, code: string): boolean {
  if (showsDate(code)) return !/[a-z[\].0#?*_]/iu.test(code.replaceAll(DATE_PARTS, ""));
  const plain = sectionOf(value, code).replace(/"[^"]*"|\\./gu, "");
  const [digits, decimals = ""] = DIGITS.exec(plain) ?? [];
  if (digits === undefined) return !/[a-z[\]@*_]/iu.test(plain);
  // Without a 0 beside the point, Excel leaves out what is not significant, but the point.
  const isWhole = /0,*(?:\.|$)/u.test(digits.replace(/,+$/u, "")) && !/[#?]/u.test(decimals);
  return isWhole && !/[a-z[\]#0?*_]/iu.test(plain.replace(DIGITS, ""));
}

/** A date or a time by its code. */
function writeDate(value: number, code: string): string {
  const seconds = Math.round(value * 86_400);
  const date = new Date(EPOCH + seconds * 1000);
  const part = (options: Intl.DateTimeFormatOptions): string =>
    dateFormat("en-US", { ...options, timeZone: "UTC" }).format(date);
  const isHalved = /am\/pm/iu.test(code);
  const hours = isHalved ? date.getUTCHours() % 12 || 12 : date.getUTCHours();
  return code.replace(
    DATE_PARTS,
    (token: string, literal?: string, escaped?: string, elapsed?: string, at = 0) => {
      if (literal !== undefined || escaped !== undefined) return literal ?? escaped ?? "";
      const unit = (elapsed ?? token).charAt(0).toLowerCase();
      const size = (elapsed ?? token).length;
      const digits = (n: number): string => String(n).padStart(Math.min(size, 2), "0");
      if (elapsed)
        return String(Math.floor(seconds / { h: 3_600, m: 60, s: 1 }[unit as "h"])).padStart(size, "0");
      const isMinute = /h[^a-z]*$/iu.test(code.slice(0, at)) || /^[^a-z]*s/iu.test(code.slice(at + size));
      switch (unit) {
        case "a":
          return date.getUTCHours() < 12 ? "AM" : "PM";
        case "y":
          return size > 2 ? String(date.getUTCFullYear()) : digits(date.getUTCFullYear() % 100);
        case "m":
          if (size > 2) return part({ month: size === 5 ? "narrow" : size === 4 ? "long" : "short" });
          return digits(isMinute ? date.getUTCMinutes() : date.getUTCMonth() + 1);
        case "d":
          return size > 2 ? part({ weekday: size === 4 ? "long" : "short" }) : digits(date.getUTCDate());
        case "h":
          return digits(hours);
        default:
          return digits(date.getUTCSeconds());
      }
    },
  );
}

/** A number as TEXT() writes it, for the usual codes: digits, thousands, shares, dates. */
export function writeByCode(value: number, code: string): string {
  if (showsDate(code) && isDay(value)) return writeDate(value, code);
  const used = sectionOf(value, code);
  const digits = DIGITS.exec(used);
  if (digits === null) return used.replaceAll(/"|\\/gu, "");
  const [whole = "", decimals = "", thousands = ""] = digits;
  const integers = whole.split(".")[0] ?? "";
  // Each comma after the last digit divides by a thousand.
  const divisor = 1000 ** (thousands || (/,*$/u.exec(integers)?.[0] ?? "")).length;
  const text = numberFormat("en-US", {
    minimumIntegerDigits: Math.max(1, integers.replace(/[^0]/gu, "").length),
    minimumFractionDigits: decimals.replace(/[^0]/gu, "").length,
    maximumFractionDigits: decimals.length,
    useGrouping: /,\S/u.test(integers),
  }).format((Math.abs(value) * (showsShare(used) ? 100 : 1)) / divisor);
  const sign = value < 0 && !code.includes(";") ? "-" : "";
  return `${sign}${used.slice(0, digits.index)}${text}${used.slice(digits.index + whole.length)}`.replaceAll(
    /"|\\/gu,
    "",
  );
}
