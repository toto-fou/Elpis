// SPDX-License-Identifier: MIT
/** packages/common/src/number-format.ts — numbers written for chart labels and comparison keys: fixed or general notation, ties rounded to even. */

const EXPONENTIAL = /^-?[0-9]\.[0-9]{100}e[+-][0-9]+$/u;

function isNumberText(s: string): s is `${number}` {
  return EXPONENTIAL.test(s);
}

/** The exact value of a finite double for `Intl.NumberFormat`, which rounds a number from its shortest decimal (1.015 → 1.02) and a decimal text exactly (1.01): 101 significant digits decide every tie, and from 2^53 up a double is an integer. */
function exact(x: number): `${number}` | bigint {
  if (Math.abs(x) >= 2 ** 53) return BigInt(x);
  if (Object.is(x, -0)) return "-0";
  const text = x.toExponential(100);
  if (!isNumberText(text)) throw new RangeError(`no exponential form for ${x}`);
  return text;
}

const formats = new Map<string, Intl.NumberFormat>();

function format(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let f = formats.get(key);
  if (f === undefined) {
    f = new Intl.NumberFormat("en-US", { roundingMode: "halfEven", useGrouping: false, ...options });
    formats.set(key, f);
  }
  return f;
}

/** NaN and the infinities read `nan`, `inf`, `-inf` (the spelling the transfer comparison keys hold). */
function nonFinite(x: number, sign: boolean): string {
  if (Number.isNaN(x)) return sign ? "+nan" : "nan";
  return x > 0 ? (sign ? "+inf" : "inf") : "-inf";
}

/** `x` with `digits` decimals, ties to even (`4.125` → `4.12`), `-0` signed; `grouping` puts "," between thousands, `sign` writes "+" before zero and positive numbers. */
export function fixedText(
  x: number,
  digits: number,
  options: { readonly grouping?: boolean; readonly sign?: boolean } = {},
): string {
  const sign = options.sign === true;
  if (!Number.isFinite(x)) return nonFinite(x, sign);
  const grouping = options.grouping === true;
  // toFixed rounds the exact value too: only a tie differs, and all it takes here is one more digit.
  if (!grouping && !sign && Math.abs(x) < 1e21 && !Number.isInteger(x * 2 * 10 ** digits))
    return x.toFixed(digits);
  const f = format(`f${digits}${grouping ? "," : ""}${sign ? "+" : ""}`, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: grouping,
    signDisplay: sign ? "always" : "auto",
  });
  return f.format(exact(x));
}

/** `x` with `precision` significant digits, ties to even, trailing zeros dropped; scientific (`1.5e-07`, `1.23e+03`) when its exponent is below -4 or from `precision` up. */
export function generalText(x: number, precision: number): string {
  if (!Number.isFinite(x)) return nonFinite(x, false);
  const parts = format(`e${precision}`, {
    notation: "scientific",
    maximumSignificantDigits: precision,
  }).formatToParts(exact(x));
  const at = parts.findIndex((p) => p.type === "exponentSeparator");
  const exponent = Number(
    parts
      .slice(at + 1)
      .map((p) => (p.type === "exponentMinusSign" ? "-" : p.value))
      .join(""),
  );
  if (exponent >= -4 && exponent < precision)
    return format(`g${precision}`, { maximumSignificantDigits: precision }).format(exact(x));
  const mantissa = parts
    .slice(0, at)
    .map((p) => p.value)
    .join("");
  return `${mantissa}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
}
