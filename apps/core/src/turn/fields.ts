// SPDX-License-Identifier: MIT
/** apps/core/src/turn/fields.ts — readers of the fields a turn reads on posted and stored messages, journal lines and its own events, each for the form its writers give the field. */

/** Text a field holds; any other value holds none. */
export const textOf = (v: unknown): string => (typeof v === "string" ? v : "");

/** A list that holds at least one item. */
export const nonEmptyList = (v: unknown): v is unknown[] => Array.isArray(v) && v.length > 0;
