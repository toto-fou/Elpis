// SPDX-License-Identifier: MIT
/** packages/i18n/src/format.ts — numbers, dates, relative times, lists and sorting in a language's conventions; one cached `Intl` object per locale and options. */
import { findLanguage, REFERENCE_LANGUAGE } from "./languages";

export type DateInput = Date | number | string;

/** The defaults of `Date.prototype.toLocaleString` and `toLocaleTimeString`. */
const DATE_TIME: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
};
const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "numeric", second: "numeric" };

const cache = new Map<string, unknown>();

function cached<T>(kind: string, locale: string, options: object | undefined, make: () => T): T {
  const key = `${kind}|${locale}|${options === undefined ? "" : JSON.stringify(options)}`;
  let value = cache.get(key) as T | undefined;
  if (value === undefined) {
    value = make();
    cache.set(key, value);
  }
  return value;
}

export interface Formats {
  /** `1 234,5` in French, `1,234.5` in English; `style: "unit"` gives `3 Mo` / `3 MB`. */
  number(value: number, options?: Intl.NumberFormatOptions): string;
  /** The date alone (`12/12/2026`, `12/12/2026`), or as `options` say. */
  date(value: DateInput, options?: Intl.DateTimeFormatOptions): string;
  /** Hours, minutes and seconds, or as `options` say. */
  time(value: DateInput, options?: Intl.DateTimeFormatOptions): string;
  /** Date and time, as `toLocaleString` writes them, or as `options` say. */
  dateTime(value: DateInput, options?: Intl.DateTimeFormatOptions): string;
  /** `il y a 3 minutes`, `in 2 days`. */
  relative(
    value: number,
    unit: Intl.RelativeTimeFormatUnit,
    options?: Intl.RelativeTimeFormatOptions,
  ): string;
  /** `a, b et c`, `a, b, and c`. */
  list(items: readonly string[], options?: Intl.ListFormatOptions): string;
  /** Comparator for `sort`, in the language's alphabetical order. */
  compare(a: string, b: string, options?: Intl.CollatorOptions): number;
}

function asDate(value: DateInput): Date {
  return value instanceof Date ? value : new Date(value);
}

/** The formats of a registry language; an unknown code formats in English. */
export function formatsFor(code: string): Formats {
  return formatsIn((findLanguage(code) ?? findLanguage(REFERENCE_LANGUAGE))?.intl ?? REFERENCE_LANGUAGE);
}

/** The formats of a locale ("de-DE"), in the registry or not. */
export function formatsIn(locale: string): Formats {
  const dates = (
    value: DateInput,
    options: Intl.DateTimeFormatOptions | undefined,
    fallback?: object,
  ): string => {
    const d = asDate(value);
    const opts = options ?? fallback;
    // An invalid date reads as `toLocaleString` writes it, rather than throwing in the middle of a render.
    if (Number.isNaN(d.getTime())) return d.toLocaleString(locale, opts);
    return cached("date", locale, opts, () => new Intl.DateTimeFormat(locale, opts)).format(d);
  };
  return {
    number: (value, options) =>
      cached("number", locale, options, () => new Intl.NumberFormat(locale, options)).format(value),
    date: (value, options) => dates(value, options),
    time: (value, options) => dates(value, options, TIME),
    dateTime: (value, options) => dates(value, options, DATE_TIME),
    relative: (value, unit, options) =>
      cached("relative", locale, options, () => new Intl.RelativeTimeFormat(locale, options)).format(
        value,
        unit,
      ),
    list: (items, options) =>
      cached("list", locale, options, () => new Intl.ListFormat(locale, options)).format(items),
    compare: (a, b, options) =>
      cached("collator", locale, options, () => new Intl.Collator(locale, options)).compare(a, b),
  };
}
