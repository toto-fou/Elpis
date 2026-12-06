// SPDX-License-Identifier: MIT
/** packages/common/src/dict.ts — a plain object read from JSON or written as a literal. */

export type Dict = Record<string, unknown>;

/** A plain object (a literal, parsed JSON, one without prototype): not an array, a Map or a class instance such as `DecimalJson`. */
export function estDict(v: unknown): v is Dict {
  if (typeof v !== "object" || v === null) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
