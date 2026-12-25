// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/division.ts — the division a formula makes on its row: whether its results add up, and whether that of the totals says the same of the whole. */
import { fold } from "../../input/fields";
import { readReference } from "./address";
import { isRate, readTableReference } from "./table";
import { functionName, tokenize } from "./tokens";
import type { Token } from "./tokens";

const SPAN = "durees?|durations?|dauer|duracion|durata";
const LIFE = "vie|life|echeances?|mensualites?|laufzeit|nutzungsdauer|plazo|durees?_d_amortissement";
const UNIT =
  "(?:ans|annees?|years?|mois|months?|trimestres?|quarters?|periodes?|periods?|jahre?|monate?|anos|meses|anni|mesi)";
const COUNT = `(?:(?:nb|nombre|number|no|num)_(?:(?:de|d|of)_)?)?${UNIT}`;
/** What an amount is spread over: a life, a term, a duration in years or months, not in hours. */
const TERM = new RegExp(
  `(?:^|_)(?:${LIFE})(?:_|$)|(?:^|_)terms?$|(?:^|_)(?:terms?|${SPAN})_(?:\\w{1,40}_)?(?<!(?:par|per)_)${UNIT}$|^${COUNT}$`,
  "u",
);
const LENGTH = new RegExp(`(?:^|_)(?:${SPAN}|${LIFE})(?:_|$)|^${COUNT}(?:_|$)`, "u");
const MEAN = /(?:^|_)(?:moy(?:en(?:ne)?)?|average|avg|mean|durchschnitt)(?:_|$)/u;
/** Whether what is divided by a cell is an amount: by a length of time, "Last year" being none, or by a rate; a mean is what the others are compared with. */
const givesAmount = (name: string): boolean =>
  TERM.test(fold(name)) || (isRate(name) && !MEAN.test(fold(name)));

/** Functions that leave a quotient what it is. */
const CLEAR = new Set(["ROUND", "ROUNDUP", "ROUNDDOWN", "ABS", "IF", "IFERROR"]);

interface Division {
  /** Its results are amounts: "[Cost]/[Years]", "[Dollars]/[Rate]". */
  addsUp: boolean;
  /** One sum divided by another, "([Revenue]-[Cost])/[Revenue]": the quotient of the totals is that of the whole. */
  isPlain: boolean;
}

/** The name of the cell of the row a formula reads there; null for a number, a function or a cell that is the same for all. */
function nameRead({ kind, text }: Token, nameOf: (column: number) => string): string | null {
  if (kind === "column") return readTableReference(text).columns.at(-1) ?? "";
  const from = kind === "reference" ? readReference(text)?.from : undefined;
  return from?.column == null || from.fixedRow ? null : nameOf(from.column);
}

/** The division by a cell of its row a formula makes, `nameOf` giving the header of a column; null when it makes none. */
export function divisionIn(formula: string, nameOf: (column: number) => string): Division | null {
  const tokens = tokenize(formula).filter(({ kind }) => kind !== "space");
  let depth = 0;
  const depths = tokens.map(({ kind }) => {
    if (kind === "close") depth -= 1;
    const own = depth;
    if (kind === "open" || kind === "function") depth += 1;
    return own;
  });
  const slashes = tokens.flatMap(({ kind, text }, i) => (kind === "operator" && text === "/" ? [i] : []));
  const namesIn = (read: readonly Token[]): string[] =>
    read.flatMap((token) => nameRead(token, nameOf) ?? []);
  const names = slashes.flatMap((slash) => {
    const by = tokens.slice(slash + 1).find(({ kind }) => kind !== "open");
    return by ? namesIn([by]) : [];
  });
  if (names.length === 0) return null;
  const before = tokens.slice(0, slashes[0]);
  const start = before.findLastIndex(({ kind }) => kind === "separator" || kind === "function") + 1;
  const divided = namesIn(before.slice(start));
  const within = depths[slashes[0] ?? 0] ?? 0;
  const isPlain =
    slashes.length === 1 &&
    tokens.every(({ kind, text }, i) => {
      if (kind === "function") return CLEAR.has(functionName(text));
      if (kind !== "operator" || !/^[-+*^&]$/u.test(text)) return true;
      const hasNumber = [tokens[i - 1], tokens[i + 1]].some((beside) => beside?.kind === "number");
      if (text === "*") return hasNumber;
      // The terms divided are cells: "([A]-[B])/[A]"; what is beside the quotient is a number: "1-[B]/[A]".
      return "+-".includes(text) && hasNumber !== (depths[i] ?? 0) > within;
    });
  // A price divided by another is no amount, nor is a length by another: "[Unit price]/[Unit cost]".
  const isRatio = divided.length > 0 && divided.every((name) => isRate(name) || LENGTH.test(fold(name)));
  return { addsUp: !isRatio && names.every(givesAmount), isPlain };
}
