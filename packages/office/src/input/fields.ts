// SPDX-License-Identifier: MIT
/** packages/office/src/input/fields.ts — tolerant reading of what a model sends: names and values near the expected ones are understood and reported, the rest is refused with an example. */
export type Fields = Record<string, unknown>;
/** Canonical name → other names accepted for it. */
export type Aliases<Name extends string = string> = Readonly<Record<Name, readonly string[]>>;
/** What was given under the canonical names of a table; reading a name that is not in it does not compile. */
export type Named<Name extends string> = { readonly [Key in Name]?: unknown };

/** What was understood for the model (`fixes`) and what it should know (`warnings`). */
export class Notes {
  readonly fixes: string[] = [];
  readonly warnings: string[] = [];

  fix(message: string): void {
    if (!this.fixes.includes(message)) this.fixes.push(message);
  }

  warn(message: string): void {
    if (!this.warnings.includes(message)) this.warnings.push(message);
  }
}

export const isFields = (value: unknown): value is Fields =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export const isEmpty = (value: unknown): boolean =>
  value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

/** "Polar Area", "polarArea", "polar-area" → "polar_area"; the letters of every alphabet are kept. */
export function fold(value: unknown): string {
  return String(value ?? "")
    .replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

/** The known fields under their canonical names, which win over the others; a renaming is reported, and a field that is not used. */
export function rename<Name extends string>(
  raw: Fields,
  aliases: Aliases<Name>,
  notes: Notes,
  where = "",
): Named<Name> {
  const canonical = new Map(
    Object.entries<readonly string[]>(aliases).flatMap(([name, others]) =>
      [name, ...others].map((n): [string, Name] => [fold(n), name as Name]),
    ),
  );
  const out: { [Key in Name]?: unknown } = {};
  const known = Object.entries(raw).map(([key, value]) => ({ key, value, name: canonical.get(fold(key)) }));
  for (const { key, value, name } of known.sort(
    (a, b) => Number(b.name === b.key) - Number(a.name === a.key),
  ))
    if (name === undefined) {
      if (!isEmpty(value)) notes.warn(`${where}'${key}' is not known: it is ignored`);
    } else if (isEmpty(out[name])) {
      if (name !== key) notes.fix(`${where}'${key}' read as '${name}'`);
      out[name] = value;
    } else if (!isEmpty(value) && value !== out[name])
      notes.warn(`${where}'${key}' is another name of '${name}', which is given: it is ignored`);
  return out;
}

/** Edits between two words, to accept a near miss. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(
        Math.min(
          (row[j] ?? 0) + 1,
          (next[j - 1] ?? 0) + 1,
          (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    row = next;
  }
  return row[b.length] ?? 0;
}

/** The candidate nearest to `word`, or null when none is close. */
export function nearest(word: string, candidates: readonly string[]): string | null {
  let best: string | null = null;
  let least = Math.max(1, Math.floor(word.length / 4)) + 1;
  for (const candidate of candidates) {
    const d = distance(word.toLowerCase(), candidate.toLowerCase());
    if (d < least) [best, least] = [candidate, d];
  }
  return best;
}

/** A value among `choices` (canonical → other spellings), or null; one that is none of them is said. */
export function choose<K extends string>(
  value: unknown,
  choices: Readonly<Record<K, readonly string[]>>,
  notes: Notes,
  what: string,
): K | null {
  if (isEmpty(value)) return null;
  const folded = fold(value);
  const names = Object.keys(choices) as K[];
  const exact = names.find((k) => folded === fold(k) || choices[k].some((alias) => fold(alias) === folded));
  const found = exact ?? (nearest(folded, names) as K | null);
  if (found === null) notes.warn(`${what} '${plainText(value)}' is not known: ${names.join(", ")}`);
  else if (found !== value) notes.fix(`${what} '${plainText(value)}' read as '${found}'`);
  return found;
}

export function wholeNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) ? value : null;
  const read = typeof value === "string" ? /^[#§nN°pP.:]*\s*(-?\d+)$/u.exec(value.trim()) : null;
  return read === null ? null : Number(read[1]);
}

/** The rows of a sheet: nothing has more places. */
const SPREAD_MOST = 1_048_576;

/** Numbers as they are given: 4, [2, 3], "2-4", "5:8"; anything else stays as it is, for the one who reads it. */
export const spread = (given: unknown): unknown[] =>
  [unwrapJson(given)].flat().flatMap((one: unknown) => {
    const [, first, last] = /^\s*(\d+)\s*(?:-|–|:|to|à)\s*(\d+)\s*$/u.exec(plainText(one)) ?? [];
    const count = Number(last) - Number(first) + 1;
    return count >= 1 && count <= SPREAD_MOST
      ? Array.from({ length: count }, (_, i) => Number(first) + i)
      : [one];
  });

export function flag(value: unknown, fallback = false): boolean {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  return ["true", "yes", "oui", "1", "on", "vrai", "y", "o"].includes(fold(value));
}

/** Whether a value says no, or nothing; any other text says yes. */
export const isOff = (value: unknown): boolean =>
  /^(?:|0|false|no|non|off|faux)$/iu.test(plainText(value).trim());

/** Text of a value: a list of texts gives paragraphs. */
export function plainText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(plainText).join("\n\n");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** A list or object sent as JSON text, read; anything else as it is. */
export function unwrapJson(value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[[{]/u.test(value)) return value;
  try {
    return JSON.parse(value) as unknown;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return value;
  }
}
