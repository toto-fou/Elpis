// SPDX-License-Identifier: MIT
/** browser-service/src/best-effort.ts — traced best-effort calls for Playwright; local twin of @elpis/commun bestEffort (the service is bundled and runs alone in the sandbox, without the core's journal). */

const CLOSED_OR_NAVIGATING =
  /target (page, context or browser )?(has been )?closed|browser has been closed|session closed|execution context was destroyed|frame was detached|navigation interrupted|navigation failed|navigating frame was detached|net::err_aborted|route is already handled/iu;

/** Failures a page or a user navigation cause by themselves: timeout, closed target, destroyed context, aborted navigation. */
export function isExpectedBrowserError(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name === "TimeoutError" || e.name === "TargetClosedError" || CLOSED_OR_NAVIGATING.test(e.message);
}

const THROTTLE_MS = 60_000;
const MAX_KEYS = 200;
const seen = new Map<string, { at: number; suppressed: number }>();

/** Trace only: label and error name, never the message (selectors, URLs and page text can be in it). */
function trace(label: string, e: unknown, expected: boolean): void {
  const name = e instanceof Error ? e.name : "non-error";
  if (expected) {
    if (process.env.ELPIS_BROWSER_DEBUG === "1") console.debug(`[browser] ${label}: ${name} (expected)`);
    return;
  }
  const key = `${label}\u0000${name}`;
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
  console.warn(`[browser] ${label}: unexpected ${name}${more}`);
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
