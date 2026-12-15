// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/core/beat-budget.ts — stream beat budget: rolling average of a beat's cost, one beat every n frames above the threshold. */

const IMAGE_MS = 1000 / 60;
const THRESHOLD_MS = 9;
const CADENCE_MAX = 6;
const FACTOR = 0.25;
const HYSTERESIS_MS = 1;
const TOLERANCE = 0.15;

interface BeatBudget {
  /** Average cost of a beat, in ms (0: no measure). */
  average: number;
  /** One beat every `cadence` frames of 1/60 s. */
  cadence: number;
  /** Time of the last beat run. */
  last: number;
}

export function createBudget(): BeatBudget {
  return { average: 0, cadence: 1, last: -Infinity };
}

/** Folds in the cost of a beat; the cadence goes up one step per 9 ms slice (half a frame) and comes back down with a margin. */
export function noteCost(b: BeatBudget, ms: number): void {
  b.average = b.average ? b.average + FACTOR * (ms - b.average) : ms;
  const target = Math.min(CADENCE_MAX, Math.max(1, Math.ceil(b.average / THRESHOLD_MS)));
  if (target >= b.cadence) b.cadence = target;
  else if (b.average <= (b.cadence - 1) * THRESHOLD_MS - HYSTERESIS_MS) b.cadence = target;
}

/** True if this beat is skipped (too close to the previous one); the buffers keep filling. At most 60 per second, whatever the screen. */
export function skipFrame(b: BeatBudget, now: number): boolean {
  if (now - b.last < (b.cadence - TOLERANCE) * IMAGE_MS) return true;
  b.last = now;
  return false;
}
