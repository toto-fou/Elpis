// SPDX-License-Identifier: MIT
/** packages/fichiers/src/trace.ts — throttled warning that keeps the error text out of the log (urls and file content may travel in it). */
import { isErrno, warnThrottled } from "@elpis/commun";

/** Warns with the error class only: the message of a git, url or file failure may carry a secret. */
export function warnNameOnly(label: string, e: unknown): void {
  warnThrottled(label, new Error(e instanceof Error ? e.name : "non-error"));
}

/** Silent for a missing path, a throttled warning for any other filesystem failure. */
export function warnUnlessMissing(label: string, e: unknown): void {
  if (!isErrno(e, "ENOENT")) warnThrottled(label, e);
}
