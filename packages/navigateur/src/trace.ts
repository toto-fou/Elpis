// SPDX-License-Identifier: MIT
/** packages/navigateur/src/trace.ts — throttled warning that keeps the error text out of the log (urls, cookies and page content may travel in it). */
import { warnThrottled } from "@elpis/commun";

/** Warns with the error class only: the message of a browser, relay or vault failure may carry a secret. */
export function warnNameOnly(label: string, e: unknown): void {
  warnThrottled(label, new Error(e instanceof Error ? e.name : "non-error"));
}
