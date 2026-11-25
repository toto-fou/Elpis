// SPDX-License-Identifier: MIT
/** apps/toolhost/src/redacted-cause.ts — path-safe error tracing: an error stripped of its message, and a warning that tolerates an absent entry. */
import { isErrno, warnThrottled } from "@elpis/common";

/** Same name and errno code as `e`, message withheld: safe to log when the message may carry user paths. */
export function redactedCause(e: unknown): Error {
  const out = new Error("details withheld");
  out.name = e instanceof Error ? e.name : "non-error";
  if (e instanceof Error && "code" in e && typeof e.code === "string") Object.assign(out, { code: e.code });
  return out;
}

/** Traces an unexpected filesystem failure without its message; a missing entry (ENOENT, ENOTDIR, ELOOP) is the expected case and stays quiet. */
export function warnUnlessAbsent(label: string, e: unknown): void {
  if (!isErrno(e, "ENOENT") && !isErrno(e, "ENOTDIR") && !isErrno(e, "ELOOP"))
    warnThrottled(label, redactedCause(e));
}

/** `.catch` handler that traces like `warnUnlessAbsent` and yields `fallback`. */
export function fallbackUnlessAbsent<T>(label: string, fallback: T): (e: unknown) => T {
  return (e) => {
    warnUnlessAbsent(label, e);
    return fallback;
  };
}
