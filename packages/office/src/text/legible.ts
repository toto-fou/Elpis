// SPDX-License-Identifier: MIT
/** packages/office/src/text/legible.ts — the texts of a request as a file can hold them: one sign for the ends of line, the commands of the formulas whole; what cannot be written is said. */
import { isFields } from "../input/fields";
import type { Fields, Notes } from "../input/fields";
import { hasIllegal } from "../ooxml/xml";
import { mathIn, unreadFormulas } from "./markdown";

const END_OF_LINE = /\r\n?|[\v\f\u0085\u2028\u2029]/gu;
const FORMULA = /\$\$[^$]{1,500}\$\$|(?<![\p{L}\p{N}$])\$[^$]{1,500}\$(?![\p{L}\p{N}])/gu;
/** What JSON makes of a backslash typed once: "\frac" is the end of a page, then "rac". */
const SWALLOWED =
  /\f(?=rac|orall)|[\b](?=ar\b|eta|inom|ig|ullet)|\t(?=imes|heta|ext\{|au\b|an\b|o\b|frac|ilde\{)|\r(?=ho\b|ight)|\n(?=eq\b|abla|u\b|otin|e\b)/gu;
const LETTERS: Readonly<Record<string, string>> = { "\f": "f", "\b": "b", "\t": "t", "\r": "r", "\n": "n" };

/** A formula with the backslashes it was typed with; what stands between two signs of money as it is. */
function whole(formula: string): string {
  const typed = formula.replace(SWALLOWED, (sign) => `\\${LETTERS[sign] ?? ""}`);
  return typed !== formula && (mathIn(typed)?.raw === typed || /\\[a-z]+\{/u.test(typed)) ? typed : formula;
}

/** The request with its texts ready to be written. */
export function legible(request: Fields, notes: Notes): Fields {
  let cleaned = 0;
  const read = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(read);
    if (isFields(value))
      return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, read(one)]));
    if (typeof value !== "string") return value;
    const text = value.replace(FORMULA, whole).replace(END_OF_LINE, "\n");
    if (hasIllegal(text)) cleaned += 1;
    for (const formula of unreadFormulas(text))
      notes.warn(`the formula ${formula} stays as it is typed: it holds a command that is not known`);
    return text;
  };
  const texts = read(request) as Fields;
  if (cleaned > 0) notes.warn(`${cleaned} text(s) written without their control characters`);
  return texts;
}
