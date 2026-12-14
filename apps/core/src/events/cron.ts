// SPDX-License-Identifier: MIT
/** apps/core/src/events/cron.ts — the shared 5-field cron matcher (`@elpis/common/cron`), with a throttled warning when a stored routine's field does not read. */
import { warnThrottled } from "@elpis/common";
import { cronMatches as matches } from "@elpis/common/cron";

export { cronFields } from "@elpis/common/cron";

function warnUnreadable(): void {
  warnThrottled(
    "[events] routine cron_expr",
    new Error("a field does not read as a number: the routine never fires"),
  );
}

/** A field that does not read (not a number, a zero step, a malformed range) never matches; the text comes from a stored routine's `cron_expr`. */
export function cronMatches(expr: string, at: Date): boolean {
  return matches(expr, at, warnUnreadable);
}
