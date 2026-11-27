// SPDX-License-Identifier: MIT
/** packages/browser/src/trace.ts — throttled warning that keeps the error text out of the log (urls, cookies and page content may travel in it). */
import { isErrno, journalDe, warnThrottled } from "@elpis/common";
import type { z } from "zod";

/** Warns with the error class only: the message of a browser, relay or vault failure may carry a secret. */
export function warnNameOnly(label: string, e: unknown): void {
  warnThrottled(label, new Error(e instanceof Error ? e.name : "non-error"));
}

const ABORT_CODES = ["ECONNRESET", "EPIPE", "ERR_STREAM_PREMATURE_CLOSE", "ERR_STREAM_DESTROYED"];

/** A client that went away mid-stream is expected (debug, class and code only); any other stream failure warns by class. */
export function traceStreamAbort(label: string, e: unknown): void {
  if (ABORT_CODES.some((c) => isErrno(e, c))) {
    journalDe("browser-relay").debug(
      `${label}: ${e instanceof Error ? e.name : "error"} ${(e as { code: string }).code}`,
    );
    return;
  }
  warnNameOnly(label, e);
}

/** Warns that a decoded value did not match its schema: the label and the issue paths, never the value. */
export function warnIssues(label: string, error: z.ZodError): void {
  const chemins = [...new Set(error.issues.map((i) => i.path.join(".") || "(root)"))].slice(0, 5).join(", ");
  warnThrottled(`${label}: unexpected shape at ${chemins}`, new Error("schema"));
}
