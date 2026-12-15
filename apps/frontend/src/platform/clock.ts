// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/clock.ts — server time as the browser sees it: the clock offset estimated from the `Date` header of responses, to measure a duration from a server timestamp. */

// The `Date` header has one-second resolution: a smaller offset is noise, not a shift.
const THRESHOLD_S = 2;
let offsetS = 0;

/** Keeps the offset between the server time (`Date` header) and the browser's; ignored when missing or unreadable. */
export function noteServerTime(header: string | null | undefined, receivedAt = Date.now()): void {
  if (!header) return;
  const serverMs = Date.parse(header);
  if (!Number.isFinite(serverMs)) return;
  const offset = (serverMs - receivedAt) / 1000;
  if (Math.abs(offset) < THRESHOLD_S) offsetS = 0;
  else if (Math.abs(offset - offsetS) >= THRESHOLD_S / 2) offsetS = offset;
}

/** Epoch seconds on the server's clock. */
export function serverNowSeconds(): number {
  return Date.now() / 1000 + offsetS;
}

/** Resets the offset (tests). */
export function resetServerTime(): void {
  offsetS = 0;
}
