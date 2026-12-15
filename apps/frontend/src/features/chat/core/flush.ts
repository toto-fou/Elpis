// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/flush.ts — constant-rate release of received text: jitter buffer (estimated rate and arrival interval), slice revealed each frame. */

const IMAGE_MS = 1000 / 60;
const FACTOR = 0.25;
const INTERVAL_MAX_MS = 300;
const CATCHUP_MS = 120;
const START_MS = 90;
const START_MIN = 3;
const ARRIVALS_START = 3;
const GROUP_MS = 5;
const DT_MIN_MS = 4;
const DT_MAX_MS = 100;

interface FlushState {
  /** Time of the last arrival folded into the averages (null: none). */
  last: number | null;
  /** Rolling average of the interval between two arrivals, capped. */
  interval: number;
  /** Rolling average of the arrival rate, in characters per millisecond. */
  rate: number;
  arrivals: number;
  /** Fraction of a character carried to the next frame. */
  rest: number;
  /** Arrivals less than 5 ms apart are grouped: a network packet is only one arrival. */
  group: { t: number; n: number } | null;
}

export function createFlush(): FlushState {
  return { last: null, interval: IMAGE_MS, rate: 0, arrivals: 0, rest: 0, group: null };
}

export function resetFlush(v: FlushState): void {
  Object.assign(v, createFlush());
}

function integrate(v: FlushState): void {
  const g = v.group;
  if (!g) return;
  if (v.last !== null) {
    const gap = Math.max(1, g.t - v.last);
    v.interval += FACTOR * (Math.min(gap, INTERVAL_MAX_MS) - v.interval);
    v.rate += FACTOR * (g.n / gap - v.rate);
  }
  v.last = g.t;
  v.arrivals++;
  v.group = null;
}

/** An arrival of `n` characters at time `t` (ms): updates the estimated rate and interval. */
export function noteArrival(v: FlushState, t: number, n: number): void {
  if (n <= 0) return;
  const g = v.group;
  if (g && t - g.t < GROUP_MS) {
    g.n += n;
    return;
  }
  integrate(v);
  v.group = { t, n };
}

/** Never cuts a UTF-16 surrogate pair nor a CRLF. */
function withoutCut(text: string, taken: number): number {
  if (taken <= 0) return 0;
  if (taken >= text.length) return text.length;
  const cc = text.charCodeAt(taken - 1);
  if (cc >= 0xd800 && cc <= 0xdbff) return taken + 1;
  if (cc === 13 && text.charCodeAt(taken) === 10) return taken + 1;
  return taken;
}

/**
 * Number of characters of `pending` to reveal at this frame (`dtMs`: time since the previous frame).
 * At the estimated rate, with a catch-up of the excess (120 ms constant); everything after a silence; never more than the wait.
 */
export function sliceChunk(v: FlushState, pending: string, now: number, dtMs: number): number {
  const remaining = pending.length;
  if (!remaining) {
    v.rest = 0;
    return 0;
  }
  if (v.group && now - v.group.t >= GROUP_MS) integrate(v);
  const dt = Math.min(DT_MAX_MS, Math.max(DT_MIN_MS, dtMs));
  const arrivals = v.arrivals + (v.group ? 1 : 0);
  // The first arrivals do not wait for an estimate.
  if (arrivals < ARRIVALS_START)
    return withoutCut(
      pending,
      Math.min(remaining, Math.max(START_MIN, Math.ceil((remaining * dt) / START_MS))),
    );
  const last = v.group ? v.group.t : (v.last ?? now);
  const silence = now - last > 2 * v.interval;
  const target = v.rate * v.interval;
  v.rest +=
    v.rate * dt +
    (Math.max(0, remaining - target) * dt) / CATCHUP_MS +
    (silence ? (remaining * dt) / CATCHUP_MS : 0);
  let taken = Math.floor(v.rest);
  if (taken < 1 && silence) taken = 1;
  taken = withoutCut(pending, Math.min(remaining, taken));
  if (taken > 0) v.rest -= taken;
  return taken;
}
