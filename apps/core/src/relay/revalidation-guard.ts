// SPDX-License-Identifier: MIT
/** apps/core/src/relay/revalidation-guard.ts — a stream's session check that closes the stream on a persistent or non-transient failure. */
import { journalDe } from "@elpis/common";

export const MAX_CONSECUTIVE_FAILURES = 3;

const TRANSIENT_CODE = /^(SQLITE_BUSY|SQLITE_LOCKED|EAGAIN|EBUSY|ETIMEDOUT|ECONNRESET|ECONNREFUSED|57P0|08)/u;

/** A failure worth retrying on the next period: busy or locked database, dropped connection, timeout. */
export function isTransient(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  const code: unknown = (e as { code?: unknown }).code;
  return e.name === "TimeoutError" || (typeof code === "string" && TRANSIENT_CODE.test(code));
}

/** Wraps a check: transient failures are tolerated up to the limit in a row; any other failure counts as an expired session. */
export function guardRevalidation(check: () => Promise<boolean>): () => Promise<boolean> {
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
        `[relay] session revalidation failed (${name}, ${failures} in a row)${close ? ": stream closed" : ""}`,
      );
      return !close;
    }
  };
}
