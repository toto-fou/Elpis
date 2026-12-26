// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/points.ts — the points of a list, given in any usual form: a text with lines, nested lists, objects. */
import { flag, isEmpty, isFields, plainText, rename, unwrapJson } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { inlineRuns } from "../../text/inline";
import type { Point } from "./forms";
import { POINT_FIELDS } from "./names";

const DEEPEST = 4;

/** The number of a point given on one line. */
const NUMBER = /^(\s*)(\d{1,2})[.)]\s+(?=[^\n]*$)/u;
/** The sign before a point, and the one before an amount: "- 12 %"; further in, it is always that of a point. */
const SIGN = /^(\s*)([-*•–+])\s+/u;
const SIGNED = /^\s?[-–+]\s+[$€£]?\d/u;

/** Lines without their numbers when these count from 1: "2026. A good year" keeps its own. */
function uncounted<Line>(lines: readonly Line[]): (Line | string)[] {
  const seen = new Set([0]);
  const numbers = lines.flatMap((line) => (typeof line === "string" && NUMBER.exec(line)?.[2]) || []);
  const isCounted = numbers.every((number) => seen.add(Number(number)).has(Number(number) - 1));
  return lines.map((line) => (isCounted && typeof line === "string" ? line.replace(NUMBER, "$1") : line));
}

/** Whether one sign before all the lines, but the one that announces them, marks a list; else "- 12 %" would say 12 % without its own. */
function isMarked(texts: readonly unknown[]): boolean {
  const lines = texts.flatMap((text) => (typeof text === "string" ? text.split("\n") : []));
  const said = lines.filter((line) => line.trim() && !/:\s*$/u.test(line));
  return said.length > 1 && new Set(said.map((line) => SIGN.exec(line)?.[2])).size === 1;
}

/** The lines of a text as points, two spaces for each level; `isTyped`: an empty one, a number and a dash stay; `isListed`: a sign before one is a mark. */
function linesAsPoints(text: string, base: number, isTyped: boolean, isListed = isMarked([text])): Point[] {
  const typed = text.split("\n");
  const lines = isTyped ? typed : uncounted(typed);
  return lines.flatMap((line) => {
    const isMark = (isListed || !SIGNED.test(line)) && !(isTyped && /^\s*[–+]/u.test(line));
    const [, indent = "", words = ""] = /^(\s*)(.*)$/u.exec(isMark ? line.replace(SIGN, "$1") : line) ?? [];
    const level = Math.min(DEEPEST, base + Math.floor(indent.replaceAll("\t", "  ").length / 2));
    return words || isTyped ? [{ runs: inlineRuns(isTyped ? words : words.trimEnd()), level }] : [];
  });
}

/** Points in any usual form: a list, a text with lines, nested lists, {text, level, items}; `isTyped` as for lines. */
export function readPoints(given: unknown, notes: Notes, base = 0, isTyped = false): Point[] {
  const value = unwrapJson(given);
  if (isEmpty(value)) return [];
  if (typeof value === "string") return linesAsPoints(value, base, isTyped);
  if (Array.isArray(value)) {
    // One sign before amounts only is theirs: "- 12 %", "- 8 %".
    const isListed =
      isMarked(value) && value.some((one) => typeof one === "string" && SIGN.test(one) && !SIGNED.test(one));
    return (isTyped ? (value as unknown[]) : uncounted<unknown>(value)).flatMap((item) =>
      typeof item === "string"
        ? linesAsPoints(item, base, isTyped, isListed || undefined)
        : readPoints(item, notes, Array.isArray(item) ? base + 1 : base, isTyped),
    );
  }
  if (!isFields(value)) return linesAsPoints(plainText(value), base, isTyped);
  const { text, level, items, bold, italic } = rename(value, POINT_FIELDS, notes, "bullet: ");
  const at = Math.min(DEEPEST, base + (typeof level === "number" ? Math.max(0, Math.trunc(level)) : 0));
  const look = { ...(flag(bold) ? { bold: true } : {}), ...(flag(italic) ? { italic: true } : {}) };
  const runs = inlineRuns(plainText(text)).map((run) => ({ ...run, ...look }));
  return [...(runs.length > 0 ? [{ runs, level: at }] : []), ...readPoints(items, notes, at + 1, isTyped)];
}
