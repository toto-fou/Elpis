// SPDX-License-Identifier: MIT
/** packages/common/src/clock.ts — the time in seconds and the written forms of a date, in local time. */

/** Seconds since 1970, with their fraction. */
export function nowSeconds(): number {
  return Date.now() / 1000;
}

const twoDigits = (n: number): string => String(n).padStart(2, "0");

/** `YYYY-MM-DD`, local time. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${twoDigits(d.getMonth() + 1)}-${twoDigits(d.getDate())}`;
}

/** `HH:MM:SS`, local time. */
export function localTime(d: Date): string {
  return `${twoDigits(d.getHours())}:${twoDigits(d.getMinutes())}:${twoDigits(d.getSeconds())}`;
}

/** `YYYYMMDD-HHMMSS`, local time. */
export function localStamp(d: Date): string {
  return `${localDay(d).replaceAll("-", "")}-${localTime(d).replaceAll(":", "")}`;
}

/** Leap year of the Gregorian calendar. */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
