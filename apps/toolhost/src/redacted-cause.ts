// SPDX-License-Identifier: MIT
/** apps/toolhost/src/redacted-cause.ts — an error stripped of its message (paths, contents) for logging. */

/** Same name and errno code as `e`, message withheld: safe to log when the message may carry user paths. */
export function redactedCause(e: unknown): Error {
  const out = new Error("details withheld");
  out.name = e instanceof Error ? e.name : "non-error";
  if (e instanceof Error && "code" in e && typeof e.code === "string") Object.assign(out, { code: e.code });
  return out;
}
