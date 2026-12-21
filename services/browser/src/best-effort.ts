// SPDX-License-Identifier: MIT
/** services/browser/src/best-effort.ts — traced best-effort calls for Playwright; local twin of @elpis/common bestEffort (the service is bundled and runs alone in the sandbox, without the core's journal). */

import type { Page } from "playwright";

// Messages of Playwright 1.65: its client TargetClosedError keeps the name "Error", so only the message tells it apart.
const CLOSED_OR_NAVIGATING =
  /target (page, context or browser )?(has been )?closed|(page|context|browser) has been closed|page crashed|frame (has been|was) detached|navigating frame was detached|element is not attached to the dom|execution context was destroyed|navigation interrupted|navigation failed|session closed|net::err_aborted|route is already handled/iu;

/** Failures a page or a user navigation cause by themselves: closed or crashed target, detached frame or element, destroyed context, aborted navigation, and the timeout of a wait that is optional where this is used. */
export function isExpectedBrowserError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name === "TimeoutError" || CLOSED_OR_NAVIGATING.test(e.message);
}

const TRANSIENT =
  /frame (has been|was) detached|element is not attached to the dom|execution context was destroyed|navigation interrupted|navigating frame was detached/iu;

/** What a poll may retry: a timeout, or the page changing under the probe (navigation, re-render); a closed or crashed target is not transient. */
export function isTransientPageError(e: unknown): boolean {
  return e instanceof Error && (e.name === "TimeoutError" || TRANSIENT.test(e.message));
}

const THROTTLE_MS = 60_000;
const MAX_KEYS = 200;
const seen = new Map<string, { at: number; suppressed: number }>();

/** First message line without URLs and quoted text (selectors, values, page content), at most 80 characters. */
export function safeDetail(e: unknown): string {
  if (!(e instanceof Error)) return "";
  const line = (e.message.split("\n")[0] ?? "")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/giu, "<url>")
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/gu, "<text>")
    .replace(/\s+/gu, " ")
    .trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** Trace of a handled failure: label and error name at debug when expected; name and sanitized detail as a throttled warning otherwise. */
function trace(label: string, e: unknown, expected: boolean): void {
  const name = e instanceof Error ? e.name : "non-error";
  if (expected) {
    if (process.env.ELPIS_BROWSER_DEBUG === "1") console.debug(`[browser] ${label}: ${name} (expected)`);
    return;
  }
  const detail = safeDetail(e);
  const key = `${label}\u0000${name}\u0000${detail}`;
  const now = Date.now();
  const entry = seen.get(key);
  if (entry !== undefined && now - entry.at < THROTTLE_MS) {
    entry.suppressed++;
    return;
  }
  if (seen.size >= MAX_KEYS) seen.clear();
  const more =
    entry !== undefined && entry.suppressed > 0 ? ` (+${entry.suppressed} similar suppressed)` : "";
  seen.set(key, { at: now, suppressed: 0 });
  console.warn(`[browser] ${label}: unexpected ${name}${detail ? `: ${detail}` : ""}${more}`);
}

function report(label: string, e: unknown, expected: (e: unknown) => boolean): void {
  let isExpected: boolean;
  try {
    isExpected = expected(e);
  } catch {
    isExpected = false;
  }
  trace(label, e, isExpected);
}

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return (
    (typeof v === "object" || typeof v === "function") &&
    v !== null &&
    "then" in v &&
    typeof v.then === "function"
  );
}

/** Runs `fn`; a failure is traced (debug when expected, throttled warn otherwise) and yields undefined. Await the async form. */
export function bestEffort<T>(
  label: string,
  fn: () => PromiseLike<T>,
  expected?: (e: unknown) => boolean,
): Promise<T | undefined>;
export function bestEffort<T>(label: string, fn: () => T, expected?: (e: unknown) => boolean): T | undefined;
export function bestEffort<T>(
  label: string,
  fn: () => T | PromiseLike<T>,
  expected: (e: unknown) => boolean = isExpectedBrowserError,
): T | undefined | Promise<T | undefined> {
  const onError = (e: unknown): undefined => {
    report(label, e, expected);
    return undefined;
  };
  try {
    const out = fn();
    return isThenable(out) ? Promise.resolve(out).then((v) => v, onError) : out;
  } catch (e) {
    return onError(e);
  }
}

/** `.catch(tolerated(label, fallback))`: expected failures are traced at debug, others warned (throttled); the fallback stands in for the value. */
export function tolerated(label: string): (e: unknown) => void;
export function tolerated<F>(label: string, fallback: F): (e: unknown) => F;
export function tolerated<F>(label: string, fallback?: F): (e: unknown) => F | undefined {
  return (e) => {
    report(label, e, isExpectedBrowserError);
    return fallback;
  };
}

/** Network idle, waited at most `ms`; a page that never goes idle is not a failure. */
export const networkQuiet = (page: Page, ms = 3000): Promise<void> =>
  page.waitForLoadState("networkidle", { timeout: ms }).catch(tolerated("networkQuiet"));

/** For a `catch (e)`: an expected failure is traced at debug and swallowed; anything else is rethrown. */
export function handleExpected(label: string, e: unknown): void {
  if (!isExpectedBrowserError(e)) throw e;
  trace(label, e, true);
}

/** For a `catch (e)` that carries on: expected failures at debug, any other one as a throttled warning. */
export function noteFailure(label: string, e: unknown): void {
  report(label, e, isExpectedBrowserError);
}

/** For a `catch (e)` around a file operation: the named errno codes are traced at debug, any other failure is warned. */
export function ignoreErrno(label: string, e: unknown, ...codes: readonly string[]): void {
  const code = typeof e === "object" && e !== null && "code" in e ? e.code : undefined;
  report(label, e, () => typeof code === "string" && codes.includes(code));
}

/** True when `e` carries the given `code` (errno or Node error code); duck-typed, so errors from another vm realm match too. */
export function isErrno(e: unknown, code: string): boolean {
  return typeof e === "object" && e !== null && "code" in e && e.code === code;
}

/** `.catch(transient(label, fallback))` for a probe polled until a condition holds: a timeout or page change gives the fallback (retry), anything else is rethrown so it reaches the caller as an explicit error. */
export function transient<F>(label: string, fallback: F): (e: unknown) => F {
  return (e) => {
    if (!isTransientPageError(e)) throw e;
    trace(label, e, true);
    return fallback;
  };
}
