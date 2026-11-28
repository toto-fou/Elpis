// SPDX-License-Identifier: MIT
/** apps/core/src/turn/fields.ts — readers of the fields of messages, events, journal lines and stored chats, each for the form its writers give the field. */

/** Text a field holds; any other value holds none. */
export const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** Text a field holds when it is not empty. */
export const nonEmptyText = (v: unknown): v is string => typeof v === "string" && v !== "";

/** A list that holds at least one item. */
export const nonEmptyList = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0;

/** A finite number a field holds; any other value holds none. */
export const finiteNumber = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The integer part of the finite number a field holds; any other value holds none. */
export function wholeNumber(v: unknown): number | null {
  const n = finiteNumber(v);
  return n === null ? null : Math.trunc(n) + 0;
}

/** A count a field holds when it is a non-zero number, cut to its integer part; else 1 (an aggregated event or a turn segment stands for one). */
export function countOf(v: unknown): number {
  return v === 0 ? 1 : (wholeNumber(v) ?? 1);
}
