// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/text.ts — texts cut, joined, searched and formatted. */
import { TEXT_MOST } from "../address";
import { UnreadFormula } from "../tree";
import { isDay, isWritten, showsDate, writeByCode } from "../number-code";
import { cellError, toNumber, toText, VALUE } from "../values";
import { num, str, truth, val, values } from "./arguments";
import type { Argument, Functions } from "./arguments";

function found(index: number): number {
  if (index < 0) throw cellError(VALUE);
  return index + 1;
}
/** A number of characters, from `least` on. */
function count(args: readonly Argument[], i: number, least = 0): number {
  const wanted = Math.trunc(num(args, i, 1));
  if (wanted < least) throw cellError(VALUE);
  return wanted;
}
/** The code of a character, from 1 to `most`. */
function codeIn(args: readonly Argument[], most: number): number {
  const code = Math.trunc(num(args, 0));
  if (code < 1 || code > most) throw cellError(VALUE);
  return code;
}
/** The characters of the Western code page, each at the number Excel gives it. */
const WESTERN = new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 256 }, (_, i) => i));

export const TEXTS: Functions = {
  CONCATENATE: (args) => args.map((a) => toText(a.value())).join(""),
  CONCAT: (args) => values(args).map(toText).join(""),
  TEXTJOIN: (args) => {
    const texts = values(args.slice(2)).map(toText);
    return (truth(args, 1, true) ? texts.filter(Boolean) : texts).join(str(args, 0));
  },
  LEFT: (args) => str(args, 0).slice(0, count(args, 1)),
  RIGHT: (args) => (count(args, 1) > 0 ? str(args, 0).slice(-count(args, 1)) : ""),
  MID: (args) => str(args, 0).slice(count(args, 1, 1) - 1, count(args, 1, 1) - 1 + count(args, 2)),
  LEN: (args) => str(args, 0).length,
  UPPER: (args) => str(args, 0).toUpperCase(),
  LOWER: (args) => str(args, 0).toLowerCase(),
  PROPER: (args) =>
    str(args, 0)
      .toLowerCase()
      .replace(/\p{L}+/gu, (w) => w.charAt(0).toUpperCase() + w.slice(1)),
  TRIM: (args) =>
    str(args, 0)
      .replace(/^ +| +$/gu, "")
      .replace(/ +/gu, " "),
  SUBSTITUTE: (args) => {
    const [text, old, fresh] = [str(args, 0), str(args, 1), str(args, 2)];
    if (!old) return text;
    if (!args[3]?.given) return text.replaceAll(old, () => fresh);
    let seen = 0;
    return text.replaceAll(old, (match) => (++seen === num(args, 3) ? fresh : match));
  },
  REPT: (args) => {
    if (str(args, 0).length * count(args, 1) > TEXT_MOST) throw cellError(VALUE);
    return str(args, 0).repeat(count(args, 1));
  },
  FIND: (args) => found(str(args, 1).indexOf(str(args, 0), count(args, 2, 1) - 1)),
  SEARCH: (args) => {
    if (/[*?~]/u.test(str(args, 0))) throw new UnreadFormula("SEARCH by a pattern");
    return found(
      str(args, 1)
        .toLowerCase()
        .indexOf(str(args, 0).toLowerCase(), count(args, 2, 1) - 1),
    );
  },
  EXACT: (args) => str(args, 0) === str(args, 1),
  VALUE: (args) => num(args, 0),
  TEXT: (args) => {
    const [value, code] = [val(args, 0), str(args, 1)];
    if (typeof value === "string") return value;
    if (/^(?:general|@)$/iu.test(code)) return toText(value);
    const number = toNumber(value);
    if (!isWritten(number, code)) throw new UnreadFormula(`TEXT by '${code}'`);
    if (showsDate(code) && !isDay(number)) throw cellError(VALUE);
    return writeByCode(number, code);
  },
  REPLACE: (args) => {
    const [text, from] = [str(args, 0), num(args, 1) - 1];
    if (from < 0 || num(args, 2) < 0) throw cellError(VALUE);
    return text.slice(0, from) + str(args, 3) + text.slice(from + num(args, 2));
  },
  CLEAN: (args) => str(args, 0).replace(/\p{Cc}/gu, ""),
  CHAR: (args) => WESTERN.charAt(codeIn(args, 255)),
  CODE: (args) => {
    const [first] = str(args, 0);
    if (first === undefined) throw cellError(VALUE);
    const code = WESTERN.indexOf(first, 1);
    return code < 0 ? 63 : code;
  },
  UNICHAR: (args) => String.fromCodePoint(codeIn(args, 0x10ffff)),
  UNICODE: (args) => str(args, 0).codePointAt(0) ?? cellError(VALUE),
};
