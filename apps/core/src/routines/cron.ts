// SPDX-License-Identifier: MIT
/** apps/core/src/routines/cron.ts — `validate_cron` (scheduling/routes_cron.py): a 5-field expression validated as an exact mirror of `cronMatches`, 400 otherwise. */
import { HttpError } from "@elpis/common";
import { cronFields } from "@elpis/common/cron";

/** Bounds per field, in the order of `cronMatches` (day of week: Monday = 1 … Sunday = 7). */
const BOUNDS: readonly (readonly [string, number, number])[] = [
  ["minute", 0, 59],
  ["hour", 0, 23],
  ["day-of-month", 1, 31],
  ["month", 1, 12],
  ["day-of-week", 1, 7],
];

/** `str.partition(sep)`: before and after the FIRST occurrence. */
function partition(s: string, sep: string): [string, string] {
  const i = s.indexOf(sep);
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + sep.length)];
}

/** One field, same precedence as the matcher (`/`, then `-`, then `,`, then a bare integer); exact integers (BigInt) for the messages. */
function validateField(token: string, low: number, high: number, field: string): void {
  if (token === "*") return;
  const integer = (raw: string): bigint => {
    const s = raw.trim();
    if (!/^-?[0-9]+$/u.test(s)) throw new HttpError(400, `Invalid cron field "${field}": "${token}"`);
    return BigInt(s);
  };
  const inRange = (v: bigint): void => {
    if (v < BigInt(low) || v > BigInt(high))
      throw new HttpError(400, `Cron field "${field}" out of range [${low}-${high}]: ${v}`);
  };
  if (token.includes("/")) {
    const [base, step] = partition(token, "/");
    if (integer(step) < 1n) throw new HttpError(400, `Cron field "${field}": step must be >= 1`);
    if (base !== "*") inRange(integer(base));
  } else if (token.includes("-")) {
    const [aText, bText] = partition(token, "-");
    const a = integer(aText);
    const b = integer(bText);
    inRange(a);
    inRange(b);
    if (a > b) throw new HttpError(400, `Cron field "${field}": reversed range ${a}-${b}`);
  } else if (token.includes(",")) {
    const elements = token.split(",");
    if (elements.some((p) => p === "")) throw new HttpError(400, `Cron field "${field}": malformed list`);
    for (const p of elements) inRange(integer(p));
  } else inRange(integer(token));
}

/** The trimmed expression if valid; a pattern the matcher would silently reject gives a 400. */
export function validateCron(expr: string | null | undefined): string {
  const e = (expr || "").trim();
  const parts = cronFields(e);
  if (parts.length !== 5)
    throw new HttpError(
      400,
      "Invalid cron expression (5 fields required: minute hour day-of-month month day-of-week)",
    );
  parts.forEach((token, i) => {
    const [field, low, high] = BOUNDS[i] as readonly [string, number, number];
    validateField(token, low, high, field);
  });
  return e;
}
