// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/days.ts — days as cells count them, from the end of 1899. */

/** Milliseconds of a day. */
export const DAY = 86_400_000;
export const EPOCH = Date.UTC(1899, 11, 30);

/** The day of a number, its time left out. */
export const dateOf = (serial: number): Date => new Date(EPOCH + Math.floor(serial) * DAY);
/** The number of a day; months are counted from 0, as in Date. */
export const serialOf = (year: number, month: number, day: number): number =>
  (Date.UTC(year, month, day) - EPOCH) / DAY;
