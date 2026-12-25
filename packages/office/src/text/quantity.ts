// SPDX-License-Identifier: MIT
/** packages/office/src/text/quantity.ts — values as people write them ("1 234,56 €", "12 %", "31/01/2026") and the format that suits a whole column. */
import { fold } from "../input/fields";
import { codeOf } from "./language";
import type { Language } from "./language";
import { daySerial, decimalsOf, formatCode, localDate, shareStyle } from "./number";

type Quantity = {
  kind: "number" | "percent" | "currency";
  value: number;
  unit: string;
  decimals: number;
};
type ColumnKind =
  "text" | "number" | "percent" | "currency" | "date" | "time" | "clock" | "boolean" | "formula";

const CURRENCY: Readonly<Record<string, string>> = {
  eur: "€",
  euro: "€",
  euros: "€",
  usd: "$",
  gbp: "£",
  jpy: "¥",
  chf: "CHF",
};
const UNIT = String.raw`€|\$|£|¥|%|[kKmM]?€|M€|Md€|k\$|M\$|CHF|EUR|USD|GBP`;
const QUANTITY = new RegExp(
  String.raw`^(?<open>\()?(?<sign>[+\-−])?(?:\s*(?<before>€|\$|£|¥))?\s*(?<digits>\d(?:[\d\s.,'’]*[\d.,])?|[.,]\d+)(?:\s*(?<after>${UNIT}))?\s*\)?$`,
  "u",
);

/** The sign that parts thousands, when it is not a space. */
type GroupSign = "," | "." | "";
const GROUP_SIGNS: Readonly<Record<string, GroupSign>> = { en: ",", de: ".", es: ".", it: "." };

/** How these numbers part their thousands: "1,200" alone does not tell, "12.5" or "1,200,000" beside it does; else the habit of the language. */
export function groupSign(texts: readonly string[], language: Language): GroupSign {
  for (const text of texts) {
    const [comma, dot] = [text.lastIndexOf(","), text.lastIndexOf(".")];
    if (comma >= 0 && dot >= 0) return comma > dot ? "." : ",";
    if (comma < 0 && dot < 0) continue;
    const sign = comma >= 0 ? "," : ".";
    const [, after = "", ...more] = text.split(sign);
    if (more.length > 0) return sign;
    if (!/^\d{3}(?!\d)/u.test(after)) return sign === "," ? "." : ",";
  }
  return GROUP_SIGNS[codeOf(language)] ?? "";
}

/** Thousands parted by one sign, always the same, then what follows the other. */
const GROUPED = /^([1-9]\d{0,2}([ '’.,])\d{3}(?:\2\d{3})*)((?!\2)[.,]\d*)?$/u;
/** The address of a machine, which reads as thousands. */
const ADDRESS = /^\d{1,3}(?:\.(?:1\d\d|2[0-4]\d|25[0-5])){3}$/u;

/** The value of digits written with any usual separators; null when they are malformed. */
function readDigits(digits: string, group: GroupSign): { value: number; decimals: number } | null {
  let text = digits.replace(/\s/gu, " ");
  if (ADDRESS.test(text)) return null;
  const [, whole = "", sign = "", rest = ""] = GROUPED.exec(text) ?? [];
  // One group after a comma or a dot may be decimals: what the other numbers show decides.
  if (whole && (rest || sign === group || !",.".includes(sign) || whole.split(sign).length > 2))
    text = whole.replaceAll(sign, "") + rest;
  text = text.replace(",", ".");
  if (!/^\d*(?:\.\d*)?$/u.test(text)) return null;
  return { value: Number(text), decimals: (text.split(".")[1] ?? "").length };
}

/** A number with its unit; null for anything that is not entirely one, a code with leading zeros included. */
export function readQuantity(text: string, group: GroupSign): Quantity | null {
  const { open, sign, before = "", digits = "", after = "" } = QUANTITY.exec(text.trim())?.groups ?? {};
  if (Boolean(open) !== text.trim().endsWith(")")) return null;
  // So many digits after a "+" are a telephone number.
  const most = sign === "+" ? 9 : 15;
  if (!digits || /^0\d/u.test(digits) || digits.replace(/\D/gu, "").length > most) return null;
  const read = readDigits(digits, group || (before === "$" || before === "£" ? "," : ""));
  if (read === null) return null;
  const value = open || sign === "-" || sign === "−" ? -read.value : read.value;
  const unit = before || (CURRENCY[after.toLowerCase()] ?? after);
  if (unit === "%") return { kind: "percent", value: value / 100, unit, decimals: read.decimals };
  return { kind: unit ? "currency" : "number", value, unit, decimals: read.decimals };
}

/** "2026-01-31", "31/01/2026", "31/01/26", "31.01.2026 14:30" → day number. */
function dayIn(text: string, monthFirst: boolean): number | null {
  const whole = text.trim();
  const time = /[T\s]([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?:\.\d+)?Z?$/u.exec(whole);
  // A year of two digits is of this century up to 29, as in Excel.
  const day = whole
    .slice(0, time?.index)
    .replace(
      /^(\d{1,2}\/\d{1,2}\/)(\d\d)$/u,
      (_, start: string, year: string) => `${start}${Number(year) < 30 ? 20 : 19}${year}`,
    );
  const [hours = 0, minutes = 0, seconds = 0] = (time ?? []).slice(1).map((part) => Number(part ?? 0));
  const fraction = (hours * 3600 + minutes * 60 + seconds) / 86_400;
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/u.exec(day);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/u.exec(day);
  if (iso === null && local === null) return null;
  const [first = 0, second = 0, third = 0] = (iso ?? local ?? []).slice(1).map(Number);
  const [year, month, date] = iso
    ? [first, second, third]
    : monthFirst
      ? [third, first, second]
      : [third, second, first];
  const real = new Date(Date.UTC(year, month - 1, date));
  if (year < 1900 || real.getUTCMonth() !== month - 1 || real.getUTCDate() !== date) return null;
  return daySerial(year, month, date) + fraction;
}

export const isMonthFirst = (language: Language): boolean => language === "en-US";

/** What is written as a day, though the calendar may not have it: "31/02/2026". */
const DAY_LIKE = /^\s*\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}(?:[T\s]\s*\d[\d:.]*Z?)?\s*$/u;
const quoted = (texts: readonly string[]): string =>
  [...new Set(texts)]
    .slice(0, 3)
    .map((text) => `'${text}'`)
    .join(", ");

/** What reads these texts as days, all in one order: the usual one, else the other when it suits them better, which `note` tells; a few that the calendar does not have stay texts, which `doubt` tells; null when they are not days. */
function dateReader(
  texts: readonly string[],
  usual: boolean,
): { read: (text: string) => number | null; note?: string; doubt?: string } | null {
  if (!texts.every((text) => DAY_LIKE.test(text))) return null;
  const inOrder = (monthFirst: boolean) => {
    const read = once((text) => dayIn(text, monthFirst));
    return { monthFirst, read, odd: texts.filter((text) => read(text) === null) };
  };
  const own = inOrder(usual);
  const other = own.odd.length > 0 ? inOrder(!usual) : own;
  const { monthFirst, read, odd } = other.odd.length < own.odd.length ? other : own;
  if (odd.length > texts.length * 0.4) return null;
  return {
    read,
    ...(monthFirst === usual
      ? {}
      : { note: `dates read as ${monthFirst ? "month/day/year" : "day/month/year"}` }),
    ...(odd.length > 0
      ? { doubt: `${odd.length} value(s) are no real date and stay text: ${quoted(odd)}` }
      : {}),
  };
}

/** The day a text alone gives; null when it gives none. */
export const readDate = (text: string, monthFirst: boolean): number | null =>
  dateReader([text], monthFirst)?.read(text) ?? null;

/** "14:30", "09:05:12", "26:15", "7h30", "8 h": a time of the day, or how long something takes. */
const CLOCK = /^\s*(\d{1,3})(?:\s?h\s?(?=\d|\s*$)|:(?=\d))([0-5]\d)?(?::([0-5]\d))?\s*$/iu;
/** The part of a day a time is. */
export function readTime(text: string): number | null {
  const [, hours, minutes = 0, seconds = 0] = CLOCK.exec(text) ?? [];
  if (hours === undefined) return null;
  return (Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)) / 86_400;
}
/** The code that shows these times: over a day, hours go on. */
function clockCode(texts: readonly string[]): string {
  const times = texts.map((text) => Math.round((readTime(text) ?? 0) * 86_400));
  return `${times.some((t) => t >= 86_400) ? "[h]" : "hh"}:mm${times.some((t) => t % 60 !== 0) ? ":ss" : ""}`;
}

const TRUTHS: Readonly<Record<string, boolean>> = {
  true: true,
  vrai: true,
  wahr: true,
  false: false,
  faux: false,
  falsch: false,
};
/** "VRAI", "FALSE": what Excel takes for a value that is true or false. */
export const readTruth = (text: string): boolean | null => TRUTHS[text.trim().toLowerCase()] ?? null;

export function dateCode(language: Language, time = false): string {
  const day = isMonthFirst(language) ? "mm/dd/yyyy" : language.startsWith("de") ? "dd.mm.yyyy" : "dd/mm/yyyy";
  return time ? `${day} hh:mm` : day;
}
function numberCode(unit: string, decimals: number, language: Language): string {
  const before = unit !== "" && language.startsWith("en") && "€$£¥".includes(unit);
  return formatCode(
    { divisor: 1, decimals, before: before ? unit : "", after: unit && !before ? `\u00a0${unit}` : "" },
    language,
  );
}
const shareCode = (decimals: number, language: Language): string =>
  formatCode({ ...shareStyle([], language), decimals }, language);

/** Headers whose digits name something instead of counting it. */
const IDENTIFIER =
  /(?:^|_)(?:id|code|ref|reference|siret|siren|tel|telephone|phone|zip|cp|postal|iban|numero|no|matricule|sku)(?:_|$)/u;
const YEAR = /(?:^|_)(?:annee|an|year|exercice|jahr|ano|anno)(?:_|$)/u;
/** Headers of numbers cut by dots, where 1.5 and 1.50 are two. */
const SECTION =
  /(?:^|_)(?:version|release|revision|section|sections|chapitre|chapter|kapitel|article|clause|paragraphe?|seccion|sezione|capitolo|capitulo)(?:_|$)/u;
/** Whether the numbers under a header name something: years, references. */
export function isNaming(name: string, numbers: readonly unknown[]): boolean {
  const header = fold(name);
  const isYear = (n: unknown): boolean => typeof n === "number" && n >= 1000 && n < 3000;
  const isWhole = (n: unknown): boolean => Number.isInteger(n);
  // "Year 2025" and "Année N" hold what that year had.
  const isOfYears = YEAR.test(header) && !/\d|_n$/u.test(header);
  return (IDENTIFIER.test(header) && numbers.every(isWhole)) || (isOfYears && numbers.every(isYear));
}

/** What a cell can hold. */
type Written = number | string | boolean | null;
export interface Column {
  kind: ColumnKind;
  /** Format code of its cells; "" for the general one. */
  code: string;
  /** What was understood of it, to be told. */
  note?: string;
  /** What is doubtful in its values, to be checked. */
  doubt?: string;
  /** The value a cell receives. */
  read: (value: unknown) => Written;
}
/** A value as it is given; the "'" typed before a number or a sign to keep it a text goes away, as in Excel. */
export function asWritten(value: unknown): Written {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  return typeof value === "string" ? value.replace(/^'(?=[\d=+\-@.])/u, "") : JSON.stringify(value);
}
/** "=A2*2", or with a space "= [Price]*2" and "= SUM(A2:A9)"; "= Margin / Revenue" and "= 13 €" explain something. */
const FORMULA =
  /^=(?:[^=<>\s]|\s+[-+(\s]*(?:[[']|\$?[A-Z]{1,3}\$?\d+(?![\p{L}\d])|[\p{L}_][\p{L}\d_.]*[[(!]|[\d.,]+\s*[-+*/^]\s*[\p{L}\d$[(.]))/u;
export const isFormula = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("=") && FORMULA.test(value);

const isPlaceholder = (value: unknown): boolean =>
  typeof value === "string" &&
  value.length < 9 &&
  /^(?:[-–—?]|n\/?[acd]|n\.[acd]\.?|tbd|néant|none|null)$/iu.test(value.trim());

/** The same text is read once: dates and percentages come back often in a column. */
function once<T>(read: (text: string) => T): (text: string) => T {
  const known = new Map<string, T>();
  return (text) => {
    let value = known.get(text);
    if (value === undefined) known.set(text, (value = read(text)));
    return value;
  };
}

/** Decimals someone types: a number that has more was computed, and shows two. */
const DECIMALS_TYPED = 4;

/** What a column holds, judged on all its values: one that is not a number makes it a column of texts. */
export function readColumn(
  name: string,
  values: readonly unknown[],
  language: Language,
  literal = false,
): Column {
  const computed = (v: unknown): boolean => !literal && isFormula(v);
  const present = values.filter((v) => v !== null && v !== undefined && v !== "" && !computed(v));
  const numbers = present.filter((v) => !isPlaceholder(v));
  // A few "n/a" or "-" do not make a column of texts.
  const filled = numbers.length >= present.length * 0.6 ? numbers : present;
  const text: Column = { kind: "text", code: "", read: asWritten };
  if (filled.length === 0) return values.some(computed) ? { ...text, kind: "formula" } : text;
  if (filled.every((v) => typeof v === "boolean")) return { ...text, kind: "boolean" };
  const header = fold(name);
  const texts = filled.filter((v): v is string => typeof v === "string");
  const group = groupSign(texts, language);
  const quantity = once((t) => readQuantity(t, group));
  if (texts.length > 0) {
    const isAll = texts.length === filled.length;
    if (isAll && IDENTIFIER.test(header) && !texts.some((t) => quantity(t)?.unit)) return text;
    const days = isAll ? dateReader(texts, isMonthFirst(language)) : null;
    if (days) {
      const time = texts.some((t) => (days.read(t) ?? 0) % 1 !== 0);
      return {
        kind: time ? "time" : "date",
        code: dateCode(language, time),
        read: (v) => (typeof v === "string" ? days.read(v) : null) ?? asWritten(v),
        ...(days.note ? { note: days.note } : {}),
        ...(days.doubt ? { doubt: days.doubt } : {}),
      };
    }
    if (isAll && texts.some((t) => /\d\s*[h:]\s*\d/iu.test(t)) && texts.every((t) => readTime(t) !== null))
      return {
        kind: "clock",
        code: clockCode(texts),
        read: (v) => (typeof v === "string" ? readTime(v) : null) ?? asWritten(v),
      };
    if (isAll && texts.every((t) => readTruth(t) !== null))
      return {
        kind: "boolean",
        code: "",
        read: (v) => (typeof v === "string" ? readTruth(v) : null) ?? asWritten(v),
        note: "read as true and false: a formula compares it with TRUE or FALSE, not with a text",
      };
    const odd = texts.filter((t) => quantity(t) === null);
    if (odd.length > 0)
      return odd.length > filled.length * 0.4 || (odd.length === texts.length && IDENTIFIER.test(header))
        ? text
        : { ...text, doubt: `its numbers stay text, for ${quoted(odd)} is not one` };
    const said = new Set(texts);
    // "1.10" after "1.9" is the tenth, not 1.1.
    const isCounted =
      SECTION.test(header) || texts.some((t) => /\.10$/u.test(t) && said.has(`${t.slice(0, -2)}9`));
    const twice = isCounted && texts.find((t) => /^\d+\.\d*0$/u.test(t) && said.has(t.replace(/0+$/u, "")));
    if (twice)
      return {
        ...text,
        doubt: `its values stay text: ${quoted([twice.replace(/0+$/u, ""), twice])} would be one number`,
      };
  }
  const units = new Set<string>();
  let decimals = 0;
  for (const v of filled) {
    const read = typeof v === "string" ? quantity(v) : null;
    if (read === null && typeof v !== "number") return text;
    units.add(read?.unit ?? "");
    if (decimals <= DECIMALS_TYPED)
      decimals = Math.max(decimals, read?.decimals ?? decimalsOf([Number(v)], DECIMALS_TYPED + 1));
  }
  if (decimals > DECIMALS_TYPED) decimals = 2;
  const [unit = ""] = units;
  const read = (v: unknown): Written => (typeof v === "string" ? quantity(v)?.value : null) ?? asWritten(v);
  if (units.size > 1)
    return {
      ...text,
      doubt: `its amounts stay text, for their units differ: ${quoted([...units].map((u) => u || "none"))}`,
    };
  if (unit === "%") return { kind: "percent", code: shareCode(Math.min(2, decimals), language), read };
  if (unit) return { kind: "currency", code: numberCode(unit, decimals, language), read };
  if (decimals === 0 && isNaming(name, filled.map(read))) return { kind: "number", code: "0", read };
  return { kind: "number", code: numberCode("", decimals, language), read };
}

/** What a code holds beside its signs: a text in quotes, a sign after "\\", "_" or "*", a colour, a condition, a locale. */
const APART =
  /("[^"]*"|[\\_*].|\[(?:black|blue|cyan|green|magenta|red|white|yellow|colou?r ?\d+|\$[^\]]*|[<>=]+-?[\d.]+)\])/iu;
const DATE_SIGNS = /\[(?:h+|m+|s+)\]|y{2,4}|m{1,5}|d{1,4}|h{1,2}|s{1,2}(?:\.0+)?|am\/pm|[\s,.:;/-]/giu;
const NUMBER_SIGNS = /[0#?.,%\s;:()+\-/$€£¥]|E[+-]/gu;

/** A format asked: the kind of its values, its code, and what was understood when it was not written as files keep it. */
export interface Format {
  kind: ColumnKind;
  code: string;
  note?: string;
}

/** A format code as files keep it, from one that may be typed as French Excel shows it ("jj/mm/aaaa", "# ##0,0 kg"); null when it is no code. */
function readCode(given: string, language: Language): Format | null {
  // The odd ones are what stands apart.
  const pieces = given.split(APART);
  const signs = pieces.filter((_, i) => i % 2 === 0).join("");
  const told = (kind: ColumnKind, change: (piece: string) => string): Format => {
    const code = pieces.map((piece, i) => (i % 2 === 0 ? change(piece) : piece)).join("");
    const note = code === given ? {} : { note: `format '${given}' read as '${code}'` };
    return { kind, code: kind === "date" ? localDate(code, language) : code, ...note };
  };
  const asDate = (piece: string): string => piece.replace(/j/giu, "d").replace(/a{2,4}/giu, "yyyy");
  if (/[ydhs]|m{3}/iu.test(asDate(signs)) && asDate(signs).replace(DATE_SIGNS, "") === "")
    return told("date", asDate);
  if (!/[0#]/u.test(signs) || signs.replace(/\p{L}+(?![+-])/gu, "").replace(NUMBER_SIGNS, "") !== "")
    return null;
  const isDecimal = !signs.includes(".");
  const asNumber = (piece: string): string =>
    (isDecimal ? piece.replace(/,(?=[0#]{1,2}(?![0#]))/gu, ".") : piece)
      .replace(/(?<=[0#])\s(?=[0#]{3})/gu, ",")
      .replace(/(?!E[+-])\p{L}+/gu, '"$&"');
  return told(signs.includes("%") ? "percent" : "number", asNumber);
}

/** The formats that have a name, by all those they are given. */
const FORMATS: readonly (readonly [names: string, read: (language: Language) => Format])[] = [
  ["number nombre decimal float", (l) => ({ kind: "number", code: numberCode("", 2, l) })],
  ["integer entier int count whole", (l) => ({ kind: "number", code: numberCode("", 0, l) })],
  [
    "% percent pourcentage pourcent percentage pct taux rate",
    (l) => ({ kind: "percent", code: shareCode(1, l) }),
  ],
  ["date jour day", (l) => ({ kind: "date", code: dateCode(l) })],
  ["datetime date_heure timestamp horodatage", (l) => ({ kind: "time", code: dateCode(l, true) })],
  ["time heure hour clock", () => ({ kind: "clock", code: "hh:mm" })],
  ["text texte string code", () => ({ kind: "text", code: "@" })],
  ["general standard normal auto default none", () => ({ kind: "number", code: "General" })],
];

/** A format asked by name ("percent", "€", "k€", "date") or by code ("0.0%"); null when it is neither. */
export function readFormat(given: string, language: Language): Format | null {
  const text = given.trim();
  const name = text === "%" ? text : fold(text);
  const [, read] = FORMATS.find(([names]) => names.split(" ").includes(name)) ?? [];
  if (read) return read(language);
  const unit = CURRENCY[text.toLowerCase()] ?? (new RegExp(`^(?:${UNIT})$`, "u").test(text) ? text : "");
  if (unit)
    return { kind: "currency", code: numberCode(unit, unit.length > 1 && unit !== "CHF" ? 0 : 2, language) };
  return readCode(text, language);
}
