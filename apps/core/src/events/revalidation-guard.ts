// SPDX-License-Identifier: MIT
/** apps/core/src/events/revalidation-guard.ts — a stream's session check that closes the stream on a persistent or non-transient failure. */
import { journalDe } from "@elpis/common";

export const MAX_CONSECUTIVE_FAILURES = 3;

const TRANSIENT_CODE = /^(SQLITE_BUSY|SQLITE_LOCKED|EAGAIN|EBUSY|ETIMEDOUT|ECONNRESET|ECONNREFUSED|08)/u;
const TRANSIENT_SQLSTATE = new Set(["40001", "40P01", "55P03", "57P01", "57P02", "57P03"]);
const MAX_CAUSE_DEPTH = 5;

/** A failure worth retrying on the next period: busy or locked database, serialization or lock conflict, dropped connection, timeout; looked up through the `cause` chain of the database error classes. */
export function isTransient(e: unknown, depth = 0): boolean {
  if (!(e instanceof Error) || depth > MAX_CAUSE_DEPTH) return false;
  const { code, sqlstate } = e as { code?: unknown; sqlstate?: unknown };
  if (
    e.name === "TimeoutError" ||
    (typeof code === "string" && TRANSIENT_CODE.test(code)) ||
    (typeof sqlstate === "string" && (TRANSIENT_SQLSTATE.has(sqlstate) || sqlstate.startsWith("08")))
  )
    return true;
  return isTransient(e.cause, depth + 1);
}

/** Wraps a check: transient failures are tolerated up to the limit in a row; any other failure counts as an expired session. */
export function guardRevalidation(check: () => Promise<boolean>, label = "[relay]"): () => Promise<boolean> {
  let failures = 0;
  return async () => {
    try {
      const valid = await check();
      failures = 0;
      return valid;
    } catch (e) {
      failures += 1;
      const close = !isTransient(e) || failures >= MAX_CONSECUTIVE_FAILURES;
      const name = e instanceof Error ? e.name : "non-error";
      journalDe("relay").error(
        `${label} session revalidation failed (${name}, ${failures} in a row)${close ? ": stream closed" : ""}`,
      );
      return !close;
    }
  };
}
