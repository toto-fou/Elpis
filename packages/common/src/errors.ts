// SPDX-License-Identifier: MIT
/** packages/common/src/errors.ts — errno narrowing, the message of an error and best-effort execution with a redacted trace. */
import { estErreurAnnulation } from "./annulation";
import { journalDe } from "./journal";
import type { Journal } from "./journal";

/** True when `e` is an error carrying the given errno code (`ENOENT`, `EEXIST`…). */
export function isErrno(e: unknown, code: string): e is NodeJS.ErrnoException {
  return typeof e === "object" && e !== null && "code" in e && e.code === code;
}

/** Nothing at that path: no such entry (`ENOENT`), or a parent that is not a folder (`ENOTDIR`). */
export function isAbsent(e: unknown): e is NodeJS.ErrnoException {
  return isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR");
}

/** Message of an error, or the thrown value as text. */
export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const MASK = "****";
const REDACTIONS: readonly [RegExp, string][] = [
  [/(\/\/)[^\s?#]*@/gu, `$1${MASK}@`],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]+/giu, `$1 ${MASK}`],
  [/\b((?:Set-)?Cookie\s*:\s*)[^\r\n]+/giu, `$1${MASK}`],
  [/\b(Authorization\s*[:=]\s*)[^\s,;]+(?:\s+[^\s,;]+)?/giu, `$1${MASK}`],
  [/([\w-]*(?:token|key|password|passwd|secret|session)s?["']?\s*[=:]\s*)["']?[^\s&"',;]+/giu, `$1${MASK}`],
];

/** Longest message kept: the patterns above take quadratic time. */
const MAX_MESSAGE = 2000;

/** Masks URL userinfo, Authorization/Bearer values and token=/key=/password= values in a message, cut to `MAX_MESSAGE` without its last, partial word. */
export function redactMessage(text: string): string {
  const kept = text.length > MAX_MESSAGE ? text.slice(0, MAX_MESSAGE).replace(/\S{1,512}$/u, "") : text;
  return REDACTIONS.reduce((out, [re, repl]) => out.replace(re, repl), kept);
}

/** Loggable description of an error (name, code, redacted message); never throws. */
function describeError(e: unknown): string {
  let text: string;
  try {
    if (e instanceof Error) {
      const code = "code" in e && typeof e.code === "string" ? ` ${e.code}` : "";
      text = `${e.name}${code}: ${redactMessage(e.message)}`;
    } else text = redactMessage(String(e));
  } catch {
    text = "unprintable error";
  }
  return text;
}

const THROTTLE_MS = 60_000;
const MAX_THROTTLE_KEYS = 500;
const throttle = new Map<string, { at: number; suppressed: number }>();

/** Warns at most once per (label, error name) per minute; the next warning carries the suppressed count. */
export function warnThrottled(label: string, error: unknown, logger?: Pick<Journal, "warn">): void {
  const name = error instanceof Error ? error.name : "non-error";
  const key = `${label}\u0000${name}`;
  const now = Date.now();
  const entry = throttle.get(key);
  if (entry !== undefined && now - entry.at < THROTTLE_MS) {
    entry.suppressed++;
    return;
  }
  if (throttle.size >= MAX_THROTTLE_KEYS) throttle.clear();
  const extra =
    entry !== undefined && entry.suppressed > 0 ? ` (+${entry.suppressed} similar suppressed)` : "";
  throttle.set(key, { at: now, suppressed: 0 });
  try {
    (logger ?? journalDe("best-effort")).warn(`${label}: ${describeError(error)}${extra}`);
  } catch {
    process.stderr.write(`best-effort: ${label} failed and the journal is unavailable\n`);
  }
}

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return (
    (typeof v === "object" || typeof v === "function") &&
    v !== null &&
    "then" in v &&
    typeof v.then === "function"
  );
}

/** Runs `fn`; a failure is logged (`debug` when `expected(e)`, throttled `warn` otherwise) and yields undefined; cancellation is rethrown, so the async form must be awaited (fire-and-forget: `bestEffortDetached`). */
export function bestEffort<T>(
  label: string,
  fn: () => PromiseLike<T>,
  expected?: (e: unknown) => boolean,
): Promise<T | undefined>;
export function bestEffort<T>(label: string, fn: () => T, expected?: (e: unknown) => boolean): T | undefined;
export function bestEffort<T>(
  label: string,
  fn: () => T | PromiseLike<T>,
  expected: (e: unknown) => boolean = () => false,
): T | undefined | Promise<T | undefined> {
  const report = (e: unknown): undefined => {
    if (estErreurAnnulation(e)) throw e;
    let isExpected: boolean;
    try {
      isExpected = expected(e);
    } catch {
      isExpected = false;
    }
    if (isExpected) {
      try {
        journalDe("best-effort").debug(`${label}: ${describeError(e)}`);
      } catch {
        process.stderr.write(`best-effort: ${label} failed and the journal is unavailable\n`);
      }
    } else warnThrottled(label, e);
    return undefined;
  };
  try {
    const out = fn();
    return isThenable(out) ? Promise.resolve(out).then((v) => v, report) : out;
  } catch (e) {
    return report(e);
  }
}

/** Fire-and-forget `bestEffort`: starts `fn` now and never rejects; a cancellation is traced at `debug`. */
export function bestEffortDetached(label: string, fn: () => unknown): void {
  const cancelled = (e: unknown): void => {
    try {
      journalDe("best-effort").debug(`${label}: canceled (${describeError(e)})`);
    } catch {
      process.stderr.write(`best-effort: ${label} canceled and the journal is unavailable\n`);
    }
  };
  try {
    const out = bestEffort(label, fn);
    if (isThenable(out)) Promise.resolve(out).then(undefined, cancelled);
  } catch (e) {
    cancelled(e);
  }
}

/** Test hook: forgets the `warnThrottled` history so each test starts unthrottled. */
export function resetWarnThrottle(): void {
  throttle.clear();
}
