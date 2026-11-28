// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/ooxml-numbers.ts — numbers written as text in the XML of an Office document: plain decimal digits only, anything else is no number. */

const WHOLE = /^\s*[+-]?[0-9]+\s*$/u;
const DECIMAL = /^\s*[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\s*$/u;

/** A whole number in ASCII digits with an optional sign, or `null`: a row, an index, an identifier. */
export function wholeNumber(text: string): number | null {
  const n = Number(text);
  return WHOLE.test(text) && Number.isSafeInteger(n) ? n : null;
}

/** A finite decimal number ("12", "-0.5", ".5", "1E-3"), or `null`: the value of a cell. */
export function decimalNumber(text: string): number | null {
  const n = Number(text);
  return DECIMAL.test(text) && Number.isFinite(n) ? n : null;
}
