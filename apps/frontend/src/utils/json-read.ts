// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/json-read.ts — defensive reading of JSON received as `unknown`: typed accessors with a fallback, never throwing. */

export type JsonObject = Record<string, unknown>;

export const isObject = (v: unknown): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The object, or an empty object. */
export const asObject = (v: unknown): JsonObject => (isObject(v) ? v : {});

/** The array, or an empty array. */
export const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The object elements of an array. */
export const asObjectArray = (v: unknown): JsonObject[] => asArray(v).filter(isObject);

/** The string elements of an array. */
export const asStringArray = (v: unknown): string[] => asArray(v).filter((x) => typeof x === "string");

export const asString = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);

export const asNumber = (v: unknown, fallback = 0): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
