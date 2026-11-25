// SPDX-License-Identifier: MIT
/** apps/toolhost/src/best-effort.ts — best effort for teardown, sweeps and background chains: cancellation stops quietly and logs carry no message. */
import { estErreurAnnulation, journalDe, warnThrottled } from "@elpis/common";

import { redactedCause } from "./redacted-cause";

/** Runs `fn`; a failure yields undefined with a message-free trace (debug for a cancellation or an `expected` error, throttled warning otherwise). */
export async function bestEffortQuiet<T>(
  label: string,
  fn: () => PromiseLike<T>,
  expected?: (e: unknown) => boolean,
): Promise<T | undefined> {
  try {
    return await fn();
  } catch (e) {
    if (estErreurAnnulation(e) || expected?.(e) === true)
      journalDe("best-effort").debug(`${label}: ${e instanceof Error ? e.name : "non-error"}`);
    else warnThrottled(label, redactedCause(e));
    return undefined;
  }
}
