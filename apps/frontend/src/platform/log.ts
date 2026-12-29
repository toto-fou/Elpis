// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/log.ts — the only place that writes to the browser console (`no-console` elsewhere). */
/* eslint-disable no-console */

const THROTTLE_MS = 60_000;
const MAX_KEYS = 500;
const lastWarnAt = new Map<string, number>();

export const log = {
  debug: (...args: unknown[]): void => console.debug(...args),
  info: (...args: unknown[]): void => console.info(...args),
  warn: (...args: unknown[]): void => console.warn(...args),
  /** Warns at most once per `key` per minute: for failures in loops, polling and rendering. */
  warnThrottled: (key: string, ...args: unknown[]): void => {
    const now = Date.now();
    const last = lastWarnAt.get(key);
    if (last !== undefined && now - last < THROTTLE_MS) return;
    if (lastWarnAt.size >= MAX_KEYS) lastWarnAt.clear();
    lastWarnAt.set(key, now);
    console.warn(...args);
  },
  error: (...args: unknown[]): void => console.error(...args),
};

const safelyAt =
  (level: "debug" | "warn") =>
  (message: string, step: () => void): void => {
    try {
      step();
    } catch (err) {
      log[level](message, err);
    }
  };

/** Runs a step whose failure is only logged: what follows runs anyway. */
export const safely = safelyAt("debug");
/** The same, for a failure worth a warning. */
export const safelyOrWarn = safelyAt("warn");
