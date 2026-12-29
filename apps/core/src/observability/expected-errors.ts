// SPDX-License-Identifier: MIT
/** apps/core/src/observability/expected-errors.ts — errors that are normal when probing system files. */
import { isErrno } from "@elpis/common";

const ABSENT_CODES = ["ENOENT", "ENOTDIR"] as const;

/** True when the file or folder does not exist (normal on some hosts); permission errors are not absence. */
export function isFsAbsent(e: unknown): boolean {
  return ABSENT_CODES.some((code) => isErrno(e, code));
}
