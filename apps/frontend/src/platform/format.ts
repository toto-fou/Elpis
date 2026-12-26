// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/format.ts — numbers, dates, relative times, lists and sorting in the interface language; read in a render, they follow a change of language. */
import { formatsFor } from "@elpis/i18n";
import type { DateInput } from "@elpis/i18n";

import { activeLanguage } from "./i18n";

const current = () => formatsFor(activeLanguage.value);

export const formatNumber = (value: number, options?: Intl.NumberFormatOptions): string =>
  current().number(value, options);
/** A number with a fixed count of decimals: `5,0`, `1,25`. */
export const formatDecimals = (value: number, digits: number): string =>
  formatNumber(value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const formatDate = (value: DateInput, options?: Intl.DateTimeFormatOptions): string =>
  current().date(value, options);
export const formatTime = (value: DateInput, options?: Intl.DateTimeFormatOptions): string =>
  current().time(value, options);
export const formatDateTime = (value: DateInput, options?: Intl.DateTimeFormatOptions): string =>
  current().dateTime(value, options);
export const formatRelative = (
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  options?: Intl.RelativeTimeFormatOptions,
): string => current().relative(value, unit, options);
export const formatList = (items: readonly string[], options?: Intl.ListFormatOptions): string =>
  current().list(items, options);
/** Comparator for `sort`, in the interface language's alphabetical order. */
export const compareText = (a: string, b: string, options?: Intl.CollatorOptions): number =>
  current().compare(a, b, options);
