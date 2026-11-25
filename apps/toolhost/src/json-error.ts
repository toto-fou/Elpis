// SPDX-License-Identifier: MIT
/** apps/toolhost/src/json-error.ts — recognises the failures of the Python-compatible JSON readers. */

/** True for a malformed or unreadable JSON document (syntax, depth, size or encoding), never for a programming error. */
export function isJsonParseError(e: unknown): boolean {
  return (
    e instanceof SyntaxError ||
    e instanceof RangeError ||
    (e instanceof Error && e.name === "ErreurLecturePy")
  );
}
