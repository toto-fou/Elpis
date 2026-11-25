// SPDX-License-Identifier: MIT
/** packages/commun/src/errors.ts — errno narrowing and best-effort execution with a redacted trace. */
import { estErreurAnnulation } from "./annulation";
import { journalDe } from "./journal";

/** True when `e` is an error carrying the given errno code (`ENOENT`, `EEXIST`…). */
export function isErrno(e: unknown, code: string): e is NodeJS.ErrnoException {
  return typeof e === "object" && e !== null && "code" in e && e.code === code;
}

const MASK = "****";
const REDACTIONS: readonly [RegExp, string][] = [
  [/(\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gu, `$1${MASK}@`],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]+/giu, `$1 ${MASK}`],
  [/\b(Authorization\s*[:=]\s*)[^\s,;]+(?:\s+[^\s,;]+)?/giu, `$1${MASK}`],
  [
    /\b((?:access_|refresh_|id_|api[_-]?)?(?:token|key|password|passwd|secret)s?\s*[=:]\s*)["']?[^\s&"',;]+/giu,
    `$1${MASK}`,
  ],
];

/** Masks URL userinfo, Authorization/Bearer values and token=/key=/password= values in a message. */
export function redactMessage(text: string): string {
  return REDACTIONS.reduce((out, [re, repl]) => out.replace(re, repl), text);
}

/** Loggable description of an error (name, code, redacted message); never throws. */
function describeError(e: unknown): string {
  let text = "unprintable error";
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

function isThenable(v: unknown): v is PromiseLike<unknown> {
  return (
    (typeof v === "object" || typeof v === "function") &&
    v !== null &&
    "then" in v &&
    typeof v.then === "function"
  );
}

/** Runs `fn`; a failure is logged (`debug` when `expected(e)`, `warn` otherwise) and yields undefined; cancellation is rethrown. */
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
    let isExpected = false;
    try {
      isExpected = expected(e);
    } catch {
      isExpected = false;
    }
    try {
      const log = journalDe("best-effort");
      (isExpected ? log.debug : log.warn)(`${label}: ${describeError(e)}`);
    } catch {
      process.stderr.write(`best-effort: ${label} failed and the journal is unavailable\n`);
    }
    return undefined;
  };
  try {
    const out = fn();
    return isThenable(out) ? Promise.resolve(out).then((v) => v, report) : out;
  } catch (e) {
    return report(e);
  }
}
