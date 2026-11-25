// SPDX-License-Identifier: MIT
/** packages/commun/src/errors.ts — narrowing of errno errors and best-effort execution with a trace. */
import { journalDe } from "./journal";

/** True when `e` is an error carrying the given errno code (`ENOENT`, `EEXIST`…). */
export function isErrno(e: unknown, code: string): boolean {
  return typeof e === "object" && e !== null && "code" in e && e.code === code;
}

/** Runs `fn`, logs a failure with its label and never throws: `debug` when `expected`, `warn` otherwise. */
export function bestEffort<T>(
  label: string,
  fn: () => Promise<T>,
  expected?: (e: unknown) => boolean,
): Promise<T | undefined>;
export function bestEffort<T>(label: string, fn: () => T, expected?: (e: unknown) => boolean): T | undefined;
export function bestEffort<T>(
  label: string,
  fn: () => T | Promise<T>,
  expected: (e: unknown) => boolean = () => false,
): T | Promise<T | undefined> | undefined {
  const report = (e: unknown): undefined => {
    const log = journalDe("best-effort");
    (expected(e) ? log.debug : log.warn)(`${label}:`, e instanceof Error ? e.message : String(e));
    return undefined;
  };
  try {
    const out = fn();
    return out instanceof Promise ? out.catch(report) : out;
  } catch (e) {
    return report(e);
  }
}
