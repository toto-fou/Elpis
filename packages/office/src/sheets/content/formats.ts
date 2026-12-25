// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/formats.ts — the formats a request names, and the numbers typed as people say percentages. */
import { isEmpty, plainText } from "../../input/fields";
import type { Notes } from "../../input/fields";
import type { Language } from "../../text/language";
import { extentOf } from "../../text/number";
import { readFormat } from "../../text/quantity";
import type { Format } from "../../text/quantity";
import type { Content } from "../formulas/values";

/** The format a request names, null when it names none; one that is not understood is said. */
export function askedFormat(given: unknown, language: Language, where: string, notes: Notes): Format | null {
  if (isEmpty(given)) return null;
  const format = readFormat(plainText(given), language);
  if (format === null) notes.warn(`${where}: format '${plainText(given)}' not understood`);
  return format;
}

/** Percentages given as 39.2 for a cell that shows 39.2 %: stored as 0.392. */
export function asShare(values: readonly Content[], where: string, notes: Notes): Content[] {
  const [, largest] = extentOf(values.map((v) => (typeof v === "number" ? Math.abs(v) : null)));
  if (largest > 1 && largest <= 2)
    notes.warn(
      `${where}: ${largest} shows ${Number((largest * 100).toPrecision(6))} %; for ${largest} %, give '${largest} %'`,
    );
  if (largest <= 2) return [...values];
  notes.fix(`${where}: numbers read as percentages (${largest} is ${largest} %)`);
  return values.map((v) => (typeof v === "number" ? v / 100 : v));
}

/** "…*100" in a column shown as a percentage would count the hundred twice. */
export function withoutHundred(formula: string, where: string, notes: Notes): string {
  if (!/\*\s*100\b|\b100\s*\*/u.test(formula)) return formula;
  notes.fix(`${where}: the percent format already multiplies by 100`);
  const [, alone] = /^(.*[^\s])\s*\*\s*100\s*$/u.exec(formula) ?? [];
  return alone ?? `(${formula})/100`;
}
