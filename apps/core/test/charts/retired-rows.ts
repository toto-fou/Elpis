// SPDX-License-Identifier: MIT
/** apps/core/test/charts/retired-rows.ts — recorded rows that pin a side effect of Python (its coercion, its dict order): a failing row is retired only when its input holds a form of a listed rule, and every rule is counted. */

export const RULES = {
  "bool-as-count":
    "true and false read as 1 and 0 (a number cell, a reference line, `top`, a list of values)",
  "non-ascii-digits":
    "digits of other scripts (Arabic-Indic, Persian, fullwidth) read as numbers or date parts",
  "c0-separators": "U+001C..U+001F read as white space in a date",
  "python-spelling":
    "a null, boolean, list or object used as text written the way Python writes it (None, True, ['a'])",
  "legend-names":
    'the legend entry of a Gantt group written "" had no series; it now has the name of its series',
  "flag-words": "a word or a number given as a yes/no option: only JSON booleans are read",
  truthiness: "0 and false read as 'nothing'; a number other than 1 read as yes",
  "unhashable-lists": "a list or object cell that stopped the engine with a TypeError",
  "messages-not-a-list": "a stored chat whose messages are not a list",
  "int-digit-limit":
    "an integer of more than 4300 digits in data sent as JSON text: Python's int() refused it, JSON reads it as Infinity",
  "integer-keys-first":
    "an object's integer-like keys (a year) come first, smallest first: tool arguments reach the engine through JSON.parse, which does not keep the order they were written in",
} as const;

export type Rule = keyof typeof RULES;

/** Parts of recorded outcomes in the written order of integer-like keys, and the same parts in the order the engine reads them (rule `integer-keys-first`). */
const INTEGER_KEYS_FIRST: readonly (readonly [string, string])[] = [
  ['[["2", "x"], ["1", "y"], ["b", 1]]', '[["1", "y"], ["2", "x"], ["b", 1]]'],
  [
    '["2", "text", null, 0, false, false, null], ["1", "number", null, 0, false, false, null]',
    '["1", "number", null, 0, false, false, null], ["2", "text", null, 0, false, false, null]',
  ],
  [
    '"columns": ["2", "1", "b"], "rows": [["a", 5, 4], ["b", 7, 3]]',
    '"columns": ["1", "2", "b"], "rows": [[5, "a", 4], [7, "b", 3]]',
  ],
];

/** `recorded` with each part above in the engine's order. */
export function integerKeysFirst(recorded: string): string {
  return INTEGER_KEYS_FIRST.reduce((text, [was, now]) => text.replaceAll(was, now), recorded);
}

const NON_ASCII_DIGIT = /(?![0-9])\p{Nd}/u;
const C0_SEPARATOR = new RegExp(`[${String.fromCharCode(0x1c)}-${String.fromCharCode(0x1f)}]`);
const OVER_DIGIT_LIMIT = /\d{4301}/u;

/** Where the rules look in a recorded call: the rows, the reference lines, `top` and the highlights. */
/** Options that are yes/no flags. */
const FLAG_KEYS: ReadonlySet<string> = new Set([
  "horizontal",
  "show_values",
  "trend",
  "stacked",
  "percent",
  "normalize",
  "empile",
]);

const VALUE_KEYS: ReadonlySet<string> = new Set(["data", "lines", "top", "highlight", "labels"]);

interface Seen {
  nonAsciiDigits: boolean;
  c0: boolean;
  booleans: boolean;
  spelled: boolean;
  flagWords: boolean;
}

function walk(v: unknown, seen: Seen, inData: boolean): void {
  if (typeof v === "boolean") {
    if (inData) seen.booleans = true;
  } else if (typeof v === "string") {
    if (NON_ASCII_DIGIT.test(v)) seen.nonAsciiDigits = true;
    if (C0_SEPARATOR.test(v)) seen.c0 = true;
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

/** The first rule whose form a recorded chart call holds, in the order of the table above; null when it holds none. */
export function ruleOfCall(args: unknown): Rule | null {
  const seen: Seen = { nonAsciiDigits: false, c0: false, booleans: false, spelled: false, flagWords: false };
  if (args !== null && typeof args === "object" && !Array.isArray(args)) {
    const data = (args as { data?: unknown }).data;
    if (typeof data === "string" && OVER_DIGIT_LIMIT.test(data)) return "int-digit-limit";
    for (const [k, v] of Object.entries(args)) {
      walk(v, seen, VALUE_KEYS.has(k));
      if (FLAG_KEYS.has(k) && typeof v !== "boolean" && v !== null) seen.flagWords = true;
      if (
        ["x", "y", "group", "size", "type", "stack", "sort"].includes(k) &&
        (Array.isArray(v) || (v !== null && typeof v === "object"))
      )
        seen.spelled = true;
    }
  }
  if (seen.nonAsciiDigits) return "non-ascii-digits";
  if (seen.c0) return "c0-separators";
  if (seen.flagWords) return "flag-words";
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

/** Model-visible sentence that replaces the recorded "list index out of range" for a markdown table made of separator lines only. */
export const TABLE_WITHOUT_ROW =
  "the table has no row (only separator lines): send a header row, then one data row per line, cells separated by |";

/** The recorded message, with the two reworded: a table of separator lines only, and a text column given as the steps of a waterfall. */
export function rewordedMessage(
  message: string,
  args: { type?: unknown; data?: unknown } | null | undefined,
): string {
  if (
    message === "list index out of range" &&
    typeof args?.data === "string" &&
    /^[\s|:-]+$/u.test(args.data)
  )
    return TABLE_WITHOUT_ROW;
  if (args?.type === "waterfall" && /^'.*'$/u.test(message))
    return `waterfall: ${message} is not a numeric column: point y at the column that holds the step values (one number per row)`;
  return message;
}
