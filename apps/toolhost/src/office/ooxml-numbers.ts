// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/ooxml-numbers.ts — a whole number written as text in the XML of an Office document: plain decimal digits only, anything else is no number. */

const WHOLE = /^\s*[+-]?[0-9]+\s*$/u;

/** A whole number in ASCII digits with an optional sign, or `null`: a row, an index, an identifier. */
export function wholeNumber(text: string): number | null {
  const n = Number(text);
  return WHOLE.test(text) && Number.isSafeInteger(n) ? n : null;
}
