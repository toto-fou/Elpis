// SPDX-License-Identifier: MIT
/** packages/office/src/text/number.ts — one way to write a set of numbers: decimals, thousands or millions, unit; as a text and as the format code Office files store. */
import { codeOf } from "./language";
import type { Language } from "./language";

export interface NumberStyle {
  /** 1, or the power of a thousand the numbers are shortened by. */
  divisor: number;
  decimals: number;
  before: string;
  after: string;
  /** The numbers are parts of 1, shown as percentages. */
  share?: boolean;
}

/** Locale tag of a format code: gives the separators of the file's language to viewers that have no locale of their own. */
const LOCALES: Readonly<Record<string, string>> = {
  fr: "[$-40C]",
  de: "[$-407]",
  es: "[$-C0A]",
  it: "[$-410]",
};
/** Thousands, millions, billions. */
const SHORT: Readonly<Record<string, readonly [string, string, string]>> = {
  fr: ["k", "M", "Md"],
  en: ["K", "M", "B"],
  de: ["Tsd.", "Mio.", "Mrd."],
  es: ["k", "M", "mM"],
  it: ["k", "Mln", "Mld"],
};
const NO_BREAK = "\u00a0";
const CURRENCIES = "€$£¥";

/** The least and the most of these numbers, a list of any length; Infinity and -Infinity when there is none. */
export function extentOf(values: Iterable<number | null>): readonly [least: number, most: number] {
  let [least, most] = [Infinity, -Infinity];
  for (const value of values)
    if (value !== null && Number.isFinite(value))
      [least, most] = [Math.min(least, value), Math.max(most, value)];
  return [least, most];
}

/** A unit of one sign (%, €) goes beside each number; a longer one is said once, in the caption. */
export const besideNumbers = (unit: string): boolean => [...unit].length === 1;

/** Decimals the numbers need, two at most (more only for numbers under 0.01). */
export function decimalsOf(values: readonly (number | null)[], most = 2): number {
  const numbers = values.filter((v): v is number => v !== null && Number.isFinite(v) && v !== 0);
  const [least, greatest] = extentOf(numbers);
  const largest = Math.max(0, -least, greatest);
  const limit = largest > 0 && largest < 0.01 ? Math.min(8, 2 - Math.floor(Math.log10(largest))) : most;
  for (let d = 0; d < limit; d++)
    if (
      numbers.every((v) => Math.abs(v * 10 ** d - Math.round(v * 10 ** d)) < 1e-6 * Math.max(1, Math.abs(v)))
    )
      return d;
  return limit;
}

/** Decimals of the graduations of an axis that shows these numbers. */
export function graduationsOf(values: readonly (number | null)[]): number {
  const [least, greatest] = extentOf(values);
  const spread = Math.max(0, greatest) - Math.min(0, least);
  return spread >= 10 || spread === 0 ? 0 : spread >= 1 ? 1 : 2;
}

/** The style that suits these numbers: large ones shortened, only useful decimals; `axis` for graduations, which need fewer. */
export function numberStyle(
  values: readonly (number | null)[],
  unit: string,
  language: Language,
  axis = false,
): NumberStyle {
  const [least, greatest] = extentOf(values);
  const [low, high] = [Math.min(0, least), Math.max(0, greatest)];
  const largest = Math.max(-low, high);
  const code = codeOf(language);
  const step = unit === "%" || largest < 100_000 ? 0 : largest >= 1e9 ? 3 : largest >= 1e6 ? 2 : 1;
  const divisor = 1000 ** step;
  const decimals = axis
    ? graduationsOf([low / divisor, high / divisor])
    : step > 0
      ? largest / divisor >= 100
        ? 0
        : 1
      : decimalsOf(values, largest >= 1000 ? 0 : largest >= 100 ? 1 : 2);
  const short = step === 0 ? "" : ((SHORT[code] ?? SHORT["en"])?.[step - 1] ?? "");
  const sign = besideNumbers(unit) ? unit : "";
  if (code === "en")
    return CURRENCIES.includes(sign)
      ? { divisor, decimals, before: sign, after: short }
      : { divisor, decimals, before: "", after: short + sign };
  const glued = sign === "%" && code === "it" ? "%" : "";
  const between = short && sign && short.endsWith(".") ? NO_BREAK : "";
  const after = glued || (short || sign ? NO_BREAK + short + between + sign : "");
  return { divisor, decimals, before: "", after };
}

/** The style of parts of 1: 0.392 → "39,2 %". */
export function shareStyle(
  values: readonly (number | null)[],
  language: Language,
  axis = false,
): NumberStyle {
  const parts = values.map((v) => (v === null ? null : v * 100));
  const { decimals } = axis ? numberStyle(parts, "%", language, true) : { decimals: decimalsOf(parts, 1) };
  const after = /^(?:en|it)/u.test(codeOf(language)) ? "%" : `${NO_BREAK}%`;
  return { divisor: 1, decimals, before: "", after, share: true };
}

const quoted = (text: string): string => (text ? `"${text.replaceAll('"', "")}"` : "");

/** Format code of a style, with the separators of the language. */
export function formatCode(style: NumberStyle, language: Language): string {
  const { divisor, decimals, before, after, share } = style;
  const places = decimals ? `.${"0".repeat(decimals)}` : "";
  const body = share
    ? `0${places}${quoted(after.replace("%", ""))}%`
    : `#,##0${places}${",".repeat(Math.round(Math.log10(divisor) / 3))}${quoted(after)}`;
  return `${LOCALES[codeOf(language)] ?? ""}${quoted(before)}${body}`;
}

/** Formats made once for each language and options: making one takes far longer than writing with it. */
function kept<Options, Format>(make: new (language: string, options: Options) => Format) {
  const known = new Map<string, Format>();
  return (language: string, options: Options): Format => {
    const key = language + JSON.stringify(options);
    const format = known.get(key) ?? new make(language, options);
    known.set(key, format);
    return format;
  };
}
export const numberFormat = kept(Intl.NumberFormat);
export const dateFormat = kept(Intl.DateTimeFormat);

/** Narrow spaces are missing from many typefaces: the plain no-break one is written instead. */
const digitsOf = (value: number, language: Language, least: number, most: number): string =>
  numberFormat(language, { minimumFractionDigits: least, maximumFractionDigits: most })
    .format(value)
    .replaceAll("\u202f", NO_BREAK);

/** A number written in a style, as Office displays it. */
export function writeNumber(value: number, style: NumberStyle, language: Language): string {
  const { decimals, before, after, divisor, share } = style;
  const digits = digitsOf((Math.abs(value) * (share ? 100 : 1)) / divisor, language, decimals, decimals);
  return `${value < 0 ? "-" : ""}${before}${digits}${after}`;
}

/** A number alone, as this language writes it. */
export const formatNumber = (value: number, language: Language, decimals = 2): string =>
  digitsOf(value, language, 0, decimals);

/** The number Office gives a day: 1 for 1 January 1900, and one too many from 1 March on, for it counts a 29 February that year. */
export function daySerial(year: number, month: number, day: number): number {
  const count = Date.UTC(year, month - 1, day) / 86_400_000 + 25_569;
  return count < 61 ? count - 1 : count;
}

/** The same count for a moment, as the clock of the machine shows it. */
export const momentSerial = (now: Date): number =>
  (now.getTime() - now.getTimezoneOffset() * 60_000) / 86_400_000 + 25_569;

/** "1 oct.", "Oct 1": a day as this language shortens it; "oct. 26" when it stands for its month. */
export function shortDay(serial: number, language: Language, month = false): string {
  const parts: Intl.DateTimeFormatOptions = month ? { year: "2-digit" } : { day: "numeric" };
  return dateFormat(language, { ...parts, month: "short", timeZone: "UTC" }).format(
    new Date((serial - 25_569 + (serial < 60 ? 1 : 0)) * 86_400_000),
  );
}

/** A date code whose month and day names are those of the language. */
export const localDate = (code: string, language: Language): string =>
  /m{3}|d{3}/iu.test(code) && !code.startsWith("[$") ? `${LOCALES[codeOf(language)] ?? ""}${code}` : code;

/** Format code of days on an axis. */
export const dayCode = (language: Language): string =>
  localDate(codeOf(language) === "en" ? "mmm\\ d" : "d\\ mmm", language);
