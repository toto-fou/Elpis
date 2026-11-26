// SPDX-License-Identifier: MIT
/** apps/core/src/loop/json-errors.ts — the errors a JSON read of model or tool text may raise: expected, never a failure of the loop. */
import { ErreurJsonPy, ErreurLecturePy, estErreurPython, JSONDecodeError } from "@elpis/common";

/** True when `e` only says that the text is not (valid, shallow enough, small-integer) JSON. */
export function isJsonReadError(e: unknown): boolean {
  return (
    e instanceof ErreurJsonPy ||
    e instanceof ErreurLecturePy ||
    e instanceof JSONDecodeError ||
    estErreurPython(e, "ValueError")
  );
}
