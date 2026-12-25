// SPDX-License-Identifier: MIT
/** packages/office/src/text/replace.ts — finds and replaces in a text that a file keeps in several pieces, each with its own look. */
import { OfficeError } from "../input/error";
import { fold, isOff, plainText } from "../input/fields";
import { alignment } from "./alignment";

/** A change to a text cut in pieces, each with its own look; returns how many places it changed. */
export type Change = (pieces: { text: string }[]) => number;

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
/** Signs that readers take for one another; a hyphen comes first in its group, where a pattern takes it as it is. */
const ALIKE = ["'’ʼ‘", '"“”„', "-‐‑–"];

/** The patterns a text is looked for with: as it is written, then whatever its case, its quotes and its spaces. */
export function searchPatterns(find: string): [exact: RegExp, loose: RegExp] {
  const sign = (c: string): string => {
    const group = ALIKE.find((signs) => signs.includes(c));
    return group ? `[${group}]` : escaped(c);
  };
  const words = find.trim().split(/\s+/u);
  const loose = words.map((word) => [...word].map(sign).join("")).join("\\s+");
  return [new RegExp(escaped(find), "gu"), new RegExp(loose, "giu")];
}

/** The pattern a model wrote itself. */
export function readPattern(text: string, ignoresCase: boolean, where: string): RegExp {
  try {
    return new RegExp(text, ignoresCase ? "giu" : "gu");
  } catch (error) {
    throw new OfficeError(`${where}: '${text}' is not a regular expression`, {
      code: "invalid_op",
      fix: `${error instanceof Error ? error.message : ""}; without regex=true the text is searched as it is`.trim(),
    });
  }
}

/** The words that replace a match: "$1" or "\\1" stands for a group. */
export const expand = (match: RegExpExecArray, by: string): string =>
  by.replace(/[$\\](\d)|\$&/gu, (_, group?: string) => match[Number(group ?? 0)] ?? "");

interface Cut {
  start: number;
  end: number;
  words: string;
}

const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+|[^\p{L}\p{N}]/gu) ?? [];

/** What really changes between two texts, the words they share left where they are. */
function changesIn(old: string, words: string, start: number): Cut[] {
  const cuts: Cut[] = [];
  let at = start;
  let isOpen = false;
  for (const [a, b] of alignment(wordsOf(old), wordsOf(words), (one, other) => one === other)) {
    const isKept = a !== undefined && b !== undefined;
    if (!isKept) {
      if (!isOpen) cuts.push({ start: at, end: at, words: "" });
      const cut = cuts.at(-1);
      if (cut) [cut.end, cut.words] = [cut.end + (a?.length ?? 0), cut.words + (b ?? "")];
    }
    isOpen = !isKept;
    at += a?.length ?? 0;
  }
  return cuts;
}

/** Puts words in the place of others: they go where these start, in the look of that piece. */
function splice(pieces: { text: string }[], { start, end, words }: Cut): void {
  let from = 0;
  let isWritten = false;
  for (const piece of pieces) {
    const to = from + piece.text.length;
    if (start === end ? start <= to && !isWritten : from < end && to > start) {
      const before = piece.text.slice(0, Math.max(0, start - from));
      piece.text = before + (isWritten ? "" : words) + piece.text.slice(Math.max(0, end - from));
      isWritten = true;
    }
    from = to;
  }
}

/** Whether some place in a text is in the middle of two pieces. */
function isAcross(pieces: readonly { text: string }[], start: number, end: number): boolean {
  let from = 0;
  return pieces.some(({ text }) => (from += text.length) > start && from < end);
}

/** Replaces the matches in a text cut in pieces; over several pieces, each keeps the look of what it still says. Returns their count. */
export function replaceAcross(
  pieces: { text: string }[],
  pattern: RegExp,
  by: (match: RegExpExecArray) => string | null,
): number {
  const whole = pieces.map((piece) => piece.text).join("");
  let count = 0;
  for (const match of [...whole.matchAll(pattern)].reverse()) {
    const words = match[0] ? by(match) : null;
    if (words === null) continue;
    count += 1;
    const [start, end] = [match.index, match.index + match[0].length];
    const cuts = isAcross(pieces, start, end) ? changesIn(match[0], words, start) : [{ start, end, words }];
    for (const cut of cuts.reverse()) splice(pieces, cut);
  }
  return count;
}

const FIELD = /\{\{\s*([^{}]{1,60}?)\s*\}\}|<<\s*([^<>]{1,60}?)\s*>>|\[([^\][\n]{2,60})\](?!\()/gu;
/** A field in brackets is known by its capital: "[Client name]", not "[1]" nor "[sic]". */
const NAMED = /^\p{Lu}[^\d|:]*:?$/u;

/** The names of the fields a text leaves to fill: {{client}}, <<client>> or [Client]. */
export const fieldsIn = (text: string): string[] =>
  [...text.matchAll(FIELD)].flatMap(([whole, braces, angles, brackets = ""]) =>
    braces || angles ? [braces ?? angles ?? ""] : NAMED.test(brackets) ? [whole] : [],
  );

/** The name of the field a text is made of, when there is nothing else in it. */
export function fieldAlone(text: string): string | null {
  const [match, ...others] = text.trim().matchAll(FIELD);
  const [whole, braces, angles, brackets] = match ?? [];
  return whole === text.trim() && others.length === 0 ? (braces ?? angles ?? brackets ?? null) : null;
}

/** What a line says only when a value does not say no: "Price{{#net}} without tax{{/net}}". */
const DECIDED = /\{\{\s*#\s*([^{}]{1,60}?)\s*\}\}([^]*?)\{\{\s*\/\s*\1\s*\}\}/gu;

/** What fills the fields of a text, and keeps or takes away what depends on one; `used` receives the names that were found. */
export function filler(
  values: Readonly<Record<string, unknown>>,
  used: Set<string>,
): (pieces: { text: string }[]) => number {
  const known = new Map(Object.entries(values).map(([name, value]) => [fold(name), { name, value }]));
  const find = (name: string): { value: unknown } | undefined => {
    const found = known.get(fold(name));
    if (found) used.add(found.name);
    return found;
  };
  const decide = (pieces: { text: string }[]): number => {
    const count = replaceAcross(pieces, DECIDED, ([, name = "", inside = ""]) => {
      const found = find(name);
      if (!found) return null;
      if (!isOff(found.value)) return inside;
      // The fields of what goes are not missing.
      for (const field of fieldsIn(inside)) find(field);
      return "";
    });
    return count > 0 ? count + decide(pieces) : 0;
  };
  return (pieces) =>
    decide(pieces) +
    replaceAcross(pieces, FIELD, ([, braces, angles, brackets]) => {
      // A mark without the other one is no field.
      const found = /^[#/^]/u.test(braces ?? "") ? undefined : find(braces ?? angles ?? brackets ?? "");
      return found ? plainText(found.value) : null;
    });
}

/** What an unfinished text leaves behind, in the words of those who write and of Word; what a template asks to write is in brackets. */
const UNFINISHED =
  /\b(?:TODO|TBD|FIXME|XXX+)\b|(?<!\p{L})à compléter\b|\bto be completed\b|\blorem ipsum\b|\bError!\s[^.]{4,60}\.|\bErreur\s!\s[^.]{4,60}\./giu;
const TO_DESCRIBE = /\[(?=\p{Lu})[^\][\n]{61,900}\]/gu;
export const unfinishedIn = (text: string): string[] =>
  [...text.matchAll(UNFINISHED), ...text.matchAll(TO_DESCRIBE)].map(([mark]) =>
    mark.length > 60 ? `${mark.slice(0, 59)}…` : mark,
  );

/** Characters of an excerpt. */
const EXCERPT_MOST = 160;

/** The words around the first match; null when there is none. */
export function excerpt(text: string, pattern: RegExp): string | null {
  const at = text.search(pattern);
  if (at < 0) return null;
  const from =
    text.length <= EXCERPT_MOST
      ? 0
      : Math.max(0, Math.min(at - EXCERPT_MOST / 4, text.length - EXCERPT_MOST));
  const part = text.slice(from, from + EXCERPT_MOST);
  return `${from > 0 ? "…" : ""}${part}${from + EXCERPT_MOST < text.length ? "…" : ""}`;
}
