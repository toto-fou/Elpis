// SPDX-License-Identifier: MIT
/** apps/core/src/turn/fields.ts — readers of the fields a turn reads on posted and stored messages, journal lines and its own events, each for the form its writers give the field. */

/** Text a field holds; any other value holds none. */
export const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** A count a field holds when it is a non-zero number, cut to its integer part; else 1 (an aggregated event or a turn segment stands for one). */
export const countOf = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v !== 0 ? Math.trunc(v) : 1;

/** A list that holds at least one item. */
export const nonEmptyList = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0;
