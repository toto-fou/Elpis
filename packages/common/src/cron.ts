// SPDX-License-Identifier: MIT
/** packages/common/src/cron.ts — 5-field cron expression matched against local time (Monday = 1 … Sunday = 7), shared by the scheduler and the routines agenda. */
import { integerFromText } from "./number-text";

/** The fields of a cron expression: runs of Unicode white space separate them, no empty field. */
export function cronFields(expr: string): string[] {
  return expr.split(/\p{White_Space}+/u).filter((f) => f !== "");
}

/** A field number: ASCII digits with an optional sign; anything else is `null` and reported once through `onUnreadable`. */
function fieldNumber(text: string, onUnreadable?: () => void): number | null {
  const n = integerFromText(text, { trim: false, unbounded: true });
  if (n !== undefined) return n;
  onUnreadable?.();
  return null;
}

function fieldMatches(pattern: string, value: number, onUnreadable?: () => void): boolean {
  if (pattern === "*") return true;
  if (pattern.includes("/")) {
    const step = fieldNumber(pattern.split("/")[1] ?? "", onUnreadable);
    return step !== null && step !== 0 && value % step === 0;
  }
  if (pattern.includes("-")) {
    const bounds = pattern.split("-");
    if (bounds.length !== 2) return false;
    const low = fieldNumber(bounds[0] ?? "", onUnreadable);
    const high = fieldNumber(bounds[1] ?? "", onUnreadable);
    return low !== null && high !== null && low <= value && value <= high;
  }
  if (pattern.includes(",")) {
    const numbers = pattern.split(",").map((p) => fieldNumber(p, onUnreadable));
    return !numbers.includes(null) && numbers.includes(value);
  }
  return fieldNumber(pattern, onUnreadable) === value;
}

/** A field that does not read (not a number, a zero step, a malformed range) never matches. */
export function cronMatches(expr: string, at: Date, onUnreadable?: () => void): boolean {
  const fields = cronFields(expr);
  if (fields.length !== 5) return false;
  const values = [
    at.getMinutes(),
    at.getHours(),
    at.getDate(),
    at.getMonth() + 1,
    ((at.getDay() + 6) % 7) + 1,
  ];
  for (let i = 0; i < 5; i++) {
    if (!fieldMatches(fields[i] as string, values[i] as number, onUnreadable)) return false;
  }
  return true;
}
