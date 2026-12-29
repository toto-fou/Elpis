// SPDX-License-Identifier: MIT
/** packages/common/src/dict.ts — a plain object read from JSON or written as a literal, and the readers of one untyped value. */

export type Dict = Record<string, unknown>;

/** A plain object (a literal, parsed JSON, one without prototype): not an array, a Map or a class instance such as `DecimalJson`. */
export function estDict(v: unknown): v is Dict {
  if (typeof v !== "object" || v === null) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** `v` when it is an object that is not an array, whatever its class (looser than `estDict`). */
export function asObject(v: unknown): Dict | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Dict) : undefined;
}

/** A plain object with at least one key. */
export function hasKeys(v: unknown): v is Dict {
  return estDict(v) && Object.keys(v).length > 0;
}

/** Text a field holds; any other value holds none. */
export function textOf(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** A finite number a field holds; any other value holds none. */
export function finiteNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
