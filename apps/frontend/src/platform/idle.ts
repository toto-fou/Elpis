// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/idle.ts — work postponed to the browser's idle time: a single task at the first idle, or a queue of slices run one by one after several seconds without gesture or stream (never right after an answer). */

import { log } from "./log";

/** Quiet time required before each background slice: no key, no press, no wheel. */
export const QUIET_MS = 5000;

type Slice = () => unknown;

const queue: Slice[] = [];
let busyCheck: () => boolean = () => false;
let lastActivityAt = 0;
let listening = false;
let scheduled = false;

/** Runs `task` when the browser is idle, after `delay` ms at the latest. */
export function whenIdle(task: () => void, delay = 3000): void {
  if (typeof window.requestIdleCallback === "function")
    window.requestIdleCallback(() => task(), { timeout: delay });
  else setTimeout(task, Math.min(delay, 1500));
}

/** What suspends background work and preloads (a stream in progress, for example). */
export function setBusyCheck(f: () => boolean): void {
  busyCheck = f;
}

/** True while background work must wait. */
export function isBusy(): boolean {
  return busyCheck();
}

function markActivity(): void {
  lastActivityAt = performance.now();
}

/** Adds background slices, run in order, one per idle callback, after `QUIET_MS` without gesture and outside streams. */
export function runWhenQuiet(...slices: Slice[]): void {
  if (!listening) {
    listening = true;
    markActivity();
    for (const type of ["keydown", "pointerdown", "wheel"])
      window.addEventListener(type, markActivity, { capture: true, passive: true });
  }
  queue.push(...slices);
  schedule(QUIET_MS);
}

/** True if a slice may start: no gesture and no stream for `QUIET_MS` (a stream in progress counts as a gesture, the quiet restarts at its end). */
function isQuiet(): boolean {
  if (isBusy()) markActivity();
  return performance.now() - lastActivityAt >= QUIET_MS;
}

function schedule(delay: number): void {
  if (scheduled || !queue.length) return;
  scheduled = true;
  setTimeout(() => {
    if (!isQuiet()) {
      scheduled = false;
      // During a stream, read again every second: its end is known to the second.
      schedule(isBusy() ? 1000 : Math.max(QUIET_MS - (performance.now() - lastActivityAt), 1000));
      return;
    }
    whenIdle(() => void runNext(), QUIET_MS);
  }, delay);
}

// One slice per callback: a gesture or a stream that came meanwhile sends it back to the next quiet time.
async function runNext(): Promise<void> {
  scheduled = false;
  if (!isQuiet()) {
    schedule(1000);
    return;
  }
  const slice = queue.shift();
  try {
    await slice?.();
  } catch (err) {
    log.debug("[idle] optional preload failed", err);
  }
  schedule(0);
}
