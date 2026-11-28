// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/ooxml-numbers.ts — numbers written as text in the XML of an Office document: the shared number text inside the white space `String.prototype.trim` removes (U+FEFF included, U+0085 not); anything else is no number. */
import { decimalFromText, integerFromText } from "@elpis/common";

/** A whole number in ASCII digits with an optional sign, or `null`: a row, an index, an identifier. */
export function wholeNumber(text: string): number | null {
  return integerFromText(text.trim(), { trim: false }) ?? null;
}

/** A finite decimal number ("12", "-0.5", ".5", "1E-3"), or `null`: the value of a cell. */
export function decimalNumber(text: string): number | null {
  return decimalFromText(text.trim(), { trim: false }) ?? null;
}
