// SPDX-License-Identifier: MIT
/** packages/security/src/trace.ts — traces of handled failures that never carry a message, key material or payload. */
import { isErrno, journalDe, warnThrottled } from "@elpis/common";

/** Predicate: the error carries one of the given errno codes. */
export const errnoIn =
  (...codes: readonly string[]) =>
  (e: unknown): boolean =>
    codes.some((c) => isErrno(e, c));

const ERRNO_CODE = /^E[A-Z0-9_]+$/u;

/** Traces a handled failure with the error name and errno code only: debug when expected, throttled warning otherwise; never throws. */
export function traceFailure(label: string, e: unknown, expected: boolean | ((e: unknown) => boolean)): void {
  try {
    const name = e instanceof Error ? e.name : "non-error";
    const raw = typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
    const code = typeof raw === "string" && ERRNO_CODE.test(raw) ? raw : undefined;
    if (typeof expected === "function" ? expected(e) : expected) {
      journalDe("securite").debug(`${label}: ${name}${code === undefined ? "" : ` ${code}`}`);
      return;
    }
    const nameOnly = Object.assign(new Error("details withheld"), { name });
    warnThrottled(label, code === undefined ? nameOnly : Object.assign(nameOnly, { code }));
  } catch {
    process.stderr.write(`securite: ${label} failed and the trace is unavailable\n`);
  }
}
