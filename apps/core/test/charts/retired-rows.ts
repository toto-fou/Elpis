// SPDX-License-Identifier: MIT
/** apps/core/test/charts/retired-rows.ts — recorded rows that pin a side effect of Python's coercion: a failing row is retired only when its input holds a form of a listed rule, and every rule is counted. */

export const RULES = {
  "bool-as-count":
    "true and false read as 1 and 0 (a number cell, a reference line, `top`, a list of values)",
  "non-ascii-digits":
    "digits of other scripts (Arabic-Indic, Persian, fullwidth) read as numbers or date parts",
  "c0-separators": "U+001C..U+001F read as white space in a date",
  "python-spelling":
    "a null, boolean, list, object, NaN or exponent float used as text written the way Python writes it (None, True, ['a'], nan, 1e-05)",
  truthiness: "0 and false read as 'nothing'; a number other than 1 read as yes",
  "unhashable-lists": "a list or object cell that stopped the engine with a TypeError",
  "messages-not-a-list": "a stored chat whose messages are not a list",
} as const;

export type Rule = keyof typeof RULES;

const NON_ASCII_DIGIT = /(?![0-9])\p{Nd}/u;
const C0_SEPARATOR = new RegExp(`[${String.fromCharCode(0x1c)}-${String.fromCharCode(0x1f)}]`);

/** Where the rules look in a recorded call: the rows, the reference lines, `top` and the highlights. */
const VALUE_KEYS: ReadonlySet<string> = new Set(["data", "lines", "top", "highlight", "labels"]);

interface Seen {
  nonAsciiDigits: boolean;
  c0: boolean;
  booleans: boolean;
  spelled: boolean;
}

function walk(v: unknown, seen: Seen, inData: boolean): void {
  if (typeof v === "boolean") {
    if (inData) seen.booleans = true;
  } else if (typeof v === "string") {
    if (NON_ASCII_DIGIT.test(v)) seen.nonAsciiDigits = true;
    if (C0_SEPARATOR.test(v)) seen.c0 = true;
  } else if (v === null) {
    if (inData) seen.spelled = true;
  } else if (typeof v === "number") {
    if (!Number.isFinite(v) || (v !== 0 && (Math.abs(v) < 1e-4 || Math.abs(v) >= 1e16))) seen.spelled = true;
  } else if (Array.isArray(v)) {
    for (const x of v) {
      if (inData && (Array.isArray(x) || (x !== null && typeof x === "object" && !isFloat(x))))
        seen.spelled = true;
      walk(x, seen, inData);
    }
  } else if (v !== null && typeof v === "object" && !isFloat(v)) {
    for (const x of Object.values(v)) {
      if (inData && (Array.isArray(x) || (x !== null && typeof x === "object" && !isFloat(x))))
        seen.spelled = true;
      walk(x, seen, inData);
    }
  }
}

/** Floats written with a point decode to an object with a numeric `valeur`. */
function isFloat(x: unknown): boolean {
  return x !== null && typeof x === "object" && "valeur" in x && typeof x.valeur === "number";
}

/** Rows of a recorded call where a key is absent in some rows (an absent cell is a null cell). */
function hasAbsentCell(data: unknown): boolean {
  if (!Array.isArray(data)) return false;
  const rows = data.filter(
    (r): r is Record<string, unknown> => r !== null && typeof r === "object" && !Array.isArray(r),
  );
  const names = new Set(rows.flatMap((r) => Object.keys(r)));
  return rows.some((r) => [...names].some((n) => !Object.hasOwn(r, n)));
}

/** The first rule whose form a recorded chart call holds, in the order of the table above; null when it holds none. */
export function ruleOfCall(args: unknown): Rule | null {
  const seen: Seen = { nonAsciiDigits: false, c0: false, booleans: false, spelled: false };
  if (args !== null && typeof args === "object" && !Array.isArray(args)) {
    for (const [k, v] of Object.entries(args)) {
      walk(v, seen, VALUE_KEYS.has(k));
      if (k === "data" && hasAbsentCell(v)) seen.spelled = true;
      if (
        ["x", "y", "group", "size", "type", "stack", "sort"].includes(k) &&
        (Array.isArray(v) || (v !== null && typeof v === "object"))
      )
        seen.spelled = true;
    }
  }
  if (seen.nonAsciiDigits) return "non-ascii-digits";
  if (seen.c0) return "c0-separators";
  if (seen.booleans) return "bool-as-count";
  if (seen.spelled) return "python-spelling";
  return null;
}

/** `truthiness` for a zero or a false that a text reader took for "nothing". */
export function ruleOfFalsyValue(v: unknown): Rule | null {
  return v === 0 || v === false ? "truthiness" : null;
}

/** Retires failing rows by rule and counts them. */
export class RetiredRows {
  readonly counts: Partial<Record<Rule, number>> = {};

  /** Runs `check`; a failure is retired when `rule` is not null, else it is rethrown. */
  run(rule: Rule | null, check: () => void): void {
    try {
      check();
    } catch (e) {
      if (rule === null) throw e;
      this.counts[rule] = (this.counts[rule] ?? 0) + 1;
    }
  }
}
