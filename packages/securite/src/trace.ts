// SPDX-License-Identifier: MIT
/** packages/securite/src/trace.ts — traces of handled failures that never carry a message, key material or payload. */
import { isErrno, journalDe, warnThrottled } from "@elpis/commun";

/** Predicate: the error carries one of the given errno codes. */
export const errnoIn =
  (...codes: readonly string[]) =>
  (e: unknown): boolean =>
    codes.some((c) => isErrno(e, c));

/** Traces a handled failure with the error name only: debug when expected, throttled warning otherwise. */
export function traceFailure(label: string, e: unknown, expected: boolean): void {
  const name = e instanceof Error ? e.name : "non-error";
  if (expected) {
    try {
      journalDe("securite").debug(`${label}: ${name}`);
    } catch {
      process.stderr.write(`securite: ${label} failed and the journal is unavailable\n`);
    }
    return;
  }
  const nameOnly = new Error("details withheld");
  nameOnly.name = name;
  warnThrottled(label, nameOnly);
}
