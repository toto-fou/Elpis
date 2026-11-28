// SPDX-License-Identifier: MIT
/** packages/common/src/number-text.ts — a number written as text: ASCII digits with an optional sign, the one reading of the number text found in config values, stored and relayed data and tool arguments. */
import { trimWhiteSpace } from "./white-space";

const INTEGER_TEXT = /^[+-]?[0-9]+$/u;
const INTEGER_TEXT_ZERO_FRACTION = /^[+-]?[0-9]+(?:\.0+)?$/u;
const DECIMAL_TEXT = /^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/u;

/** How a caller reads number text: `trim` (default true) ignores the surrounding `trimWhiteSpace` white space; `unbounded` reads text past the exact range as the nearest double (±Infinity past the doubles) instead of refusing it. */
interface NumberTextOptions {
  readonly trim?: boolean;
  readonly unbounded?: boolean;
}

/** The integer `text` writes ("8080", " -3 ", "+007"), or `undefined`: no "_", no other digits, no "1e3", no hex, no fraction unless `zeroFraction` accepts a zero one ("5.0"); a safe integer unless `unbounded`. */
export function integerFromText(
  text: string,
  options: NumberTextOptions & { readonly zeroFraction?: boolean } = {},
): number | undefined {
  const bare = options.trim === false ? text : trimWhiteSpace(text);
  const form = options.zeroFraction === true ? INTEGER_TEXT_ZERO_FRACTION : INTEGER_TEXT;
  if (!form.test(bare)) return undefined;
  const n = Number(bare);
  return options.unbounded === true || Number.isSafeInteger(n) ? n : undefined;
}

/** The decimal `text` writes ("0.6", ".5", "5.", "-1E-3"), or `undefined`: no "nan", no "inf", no "_", no other digits, no hex, no "1,5"; finite unless `unbounded`. */
export function decimalFromText(text: string, options: NumberTextOptions = {}): number | undefined {
  const bare = options.trim === false ? text : trimWhiteSpace(text);
  if (!DECIMAL_TEXT.test(bare)) return undefined;
  const n = Number(bare);
  return options.unbounded === true || Number.isFinite(n) ? n : undefined;
}
