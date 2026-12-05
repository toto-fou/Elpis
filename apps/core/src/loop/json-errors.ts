// SPDX-License-Identifier: MIT
/** apps/core/src/loop/json-errors.ts — the errors a JSON read of model or tool text may raise: expected, never a failure of the loop. */

/** True when `e` only says that the text is not JSON (`JSON.parse`). */
export function isJsonReadError(e: unknown): boolean {
  return e instanceof SyntaxError;
}
