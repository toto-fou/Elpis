// SPDX-License-Identifier: MIT
/** apps/core/src/observability/expected-errors.ts — errors that are normal when probing system files or parsing stored values. */
import { ErreurJsonPy, ErreurPython, isErrno } from "@elpis/common";

const ABSENT_CODES = ["ENOENT", "ENOTDIR"] as const;

/** True when the file or folder does not exist (normal on some hosts); permission errors are not absence. */
export function isFsAbsent(e: unknown): boolean {
  return ABSENT_CODES.some((code) => isErrno(e, code));
}

/** True when a stored value could not be parsed or converted (malformed row or payload). */
export function isBadValue(e: unknown): boolean {
  return e instanceof ErreurPython || e instanceof ErreurJsonPy;
}
