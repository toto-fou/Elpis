// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/slash-search.ts — search of the "/" menu: how close a row is to the typed text, and a typing mistake in a command name. */
import { stripAccents } from "../../settings/rail.ts";

interface Searchable {
  readonly title: string;
  /** Other exact name: the last part of the title, or a shortcut. */
  readonly short?: string;
  readonly words?: string;
  readonly detail?: string;
}

/** Texts without their accents, kept while the menu is open: the same ones are searched at every key. */
const plainTexts = new Map<string, string>();
export const forgetTexts = (): void => plainTexts.clear();
function plain(text = ""): string {
  let known = plainTexts.get(text);
  if (known === undefined) plainTexts.set(text, (known = stripAccents(text)));
  return known;
}

export const wordsOf = (text: string): string[] =>
  stripAccents(text)
    .split(/[^\p{L}\p{N}.]+/u)
    .filter(Boolean);

/** Rank of the rows for a typed text, the closest first: 0 same title, 1 its start, 2 its words, 3 the keywords, 4 inside the title, 5 the detail; `null` when nothing matches up to `last`. */
export function rankFor(typed: string, last = 5): (row: Searchable) => number | null {
  const q = stripAccents(typed).trim().replace(/^-+/, "");
  const words = wordsOf(q);
  // Each typed word starts one of the text; long prompts are not split on every key.
  const starts = words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}.])${w.replaceAll(".", "\\.")}`, "u"));
  const startIn = (...texts: string[]): boolean => starts.every((re) => texts.some((x) => re.test(x)));
  const inside = (...texts: string[]): boolean =>
    words.every((w) => w.length > 2 && texts.some((x) => x.includes(w)));
  return (row) => {
    if (!words.length) return null;
    const title = plain(row.title);
    if (title === q || plain(row.short) === q) return 0;
    if (title.startsWith(q)) return 1;
    if (last > 1 && startIn(title)) return 2;
    if (last > 2 && startIn(title, plain(row.words))) return 3;
    if (last > 3 && inside(title)) return 4;
    if (last < 5) return null;
    const detail = plain(row.detail);
    return startIn(title, plain(row.words), detail) || inside(title, detail) ? 5 : null;
  };
}

/** Rows that have a rank, the closest first; equal ranks keep their order. */
export const closest = <T>(rows: readonly T[], rankOf: (row: T) => number | null): T[] =>
  rows
    .map((row) => ({ row, rank: rankOf(row) ?? Infinity }))
    .filter((x) => x.rank < Infinity)
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.row);

/** One letter added, missing or wrong, or two letters swapped. */
export function oneMistake(a: string, b: string): boolean {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return (
    x.slice(1) === y.slice(1) ||
    x.slice(1) === y ||
    x === y.slice(1) ||
    (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2))
  );
}
