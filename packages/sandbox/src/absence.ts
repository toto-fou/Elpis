// SPDX-License-Identifier: MIT
/** packages/sandbox/src/absence.ts — traces a filesystem failure unless it only means "nothing there". */
import { isErrno, journalDe, warnThrottled } from "@elpis/common";

/** Silent for a missing path (ENOENT/ENOTDIR), a throttled warning for any other filesystem failure. */
export function warnUnlessAbsent(label: string, e: unknown): void {
  if (isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR")) return;
  warnThrottled(label, e);
}

function describeClass(e: unknown): Error {
  const code = typeof e === "object" && e !== null && "code" in e && typeof e.code === "string" ? e.code : "";
  const out = new Error(code);
  out.name = e instanceof Error ? e.name : "non-error";
  return out;
}

/** Throttled warning that keeps the error text out of the log (Docker output may carry host paths): class and code only. */
export function warnClass(label: string, e: unknown): void {
  warnThrottled(label, describeClass(e));
}

/** Debug trace of an expected failure, class and code only. */
export function debugClass(label: string, e: unknown): void {
  const d = describeClass(e);
  journalDe("sandbox").debug(`${label}: ${d.name}${d.message ? ` ${d.message}` : ""}`);
}
