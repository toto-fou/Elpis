// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/result-code.ts — the format a formula's result deserves, deduced from the cells it computes: a sum of euros is in euros, a margin over a revenue is a share. */
import { fold } from "../../input/fields";
import type { Language } from "../../text/language";
import { readFormat } from "../../text/quantity";
import { isSameName } from "./address";
import { lasting, showsClock, showsDate, showsShare, withPlaces } from "./number-code";
import { parseFormula } from "./parser";
import { isRate, readTableReference } from "./table";
import type { TableArea } from "./table";
import { UnreadFormula } from "./tree";
import type { FormulaNode } from "./tree";

/** Format of what a function gives, whatever it reads, → its functions. */
const GIVEN = Object.fromEntries(
  Object.entries({
    integer:
      "COUNT COUNTA COUNTIF COUNTIFS COUNTBLANK LEN MATCH XMATCH ROWS COLUMNS ROW COLUMN MONTH DAY DAYS DAYS360 DATEDIF " +
      "NETWORKDAYS NETWORKDAYS.INTL RANK RANK.EQ WEEKDAY WEEKNUM ISOWEEKNUM HOUR MINUTE SECOND",
    number: "YEARFRAC NPER CORREL PEARSON RSQ",
    percent: "IRR XIRR MIRR RATE EFFECT NOMINAL RRI",
    date: "TODAY DATE DATEVALUE EDATE EOMONTH WORKDAY WORKDAY.INTL",
    datetime: "NOW",
    time: "TIME TIMEVALUE",
  }).flatMap(([format, names]) => names.split(" ").map((name) => [name, format])),
) as Readonly<Record<string, string>>;
/** Function → the argument whose format its result keeps. */
const KEPT: Readonly<Record<string, number>> = {
  SUBTOTAL: 1,
  SUMIF: 2,
  AVERAGEIF: 2,
  IF: 1,
  IFS: 1,
  XLOOKUP: 2,
  HLOOKUP: 1,
  NPV: 1,
  XNPV: 1,
  PMT: 2,
  PV: 2,
  FV: 2,
  CUMIPMT: 2,
  CUMPRINC: 2,
  IPMT: 3,
  PPMT: 3,
};
const RATIO =
  /(?:^|_)(?:taux|part|parts|pct|pourcentage|ratio|marge_brute_pct|share|rate|percent|percentage|growth|croissance|evolution|variation|progression|rendement|conversion|realise|atteinte)(?:_|$)|%/u;

/** Headers of what is counted in another unit than a share: "Quantity", "Payback (years)". */
const COUNTED =
  /(?:^|_)(?:quantites?|qtes?|qty|quantity|nombre|nb|number|count|unites|units|fois|times|multiple|coef(?:ficient)?|annees|ans|years|mois|months|jours|days)(?:_|$)/u;

const hasUnit = (code: string): boolean => /"[^"]*[^\s\u00a0"][^"]*"/u.test(code);
/** Format code for the result of a formula, from the code of the cells it reads; "" when nothing can be deduced. */
export function resultCode(
  formula: string,
  header: string,
  codeAt: (sheet: string | null, row: number, column: number) => string,
  tables: readonly TableArea[],
  language: Language,
): string {
  const named = (name: string): string => readFormat(name, language)?.code ?? "";
  const ratio = header.includes("%") || RATIO.test(fold(header));
  const isCounted = !ratio && COUNTED.test(fold(header));
  /** Whether a formula reads the price of one piece: what it divides is a quantity. */
  const isPrice = (node: FormulaNode): boolean =>
    node.type === "column" && isRate(readTableReference(node.text).columns.at(-1) ?? "");
  const read = (node: FormulaNode): string => {
    switch (node.type) {
      case "reference": {
        const { sheet, from } = node.reference;
        return codeAt(sheet, from.row ?? 1, from.column ?? 1);
      }
      case "column": {
        const { table: name, columns } = readTableReference(node.text);
        const table = tables.find((t) => isSameName(t.name, name));
        const at = table?.columns.indexOf(columns.at(-1) ?? "") ?? -1;
        return table && at >= 0 ? codeAt(table.sheet, table.area.top + 1, table.area.left + at) : "";
      }
      case "negate":
        return read(node.of);
      case "percent":
        return named("percent");
      case "operation": {
        const [left, right] = [read(node.left), read(node.right)];
        switch (node.operator) {
          case "+":
          case "-":
            if (showsClock(left) && (!right || showsClock(right))) return "[h]:mm";
            if (node.operator === "-" && showsDate(left) && showsDate(right)) return named("integer");
            return left || right;
          case "*":
            if (showsDate(left) || showsDate(right)) return named("number");
            if (showsShare(left)) return right;
            return showsShare(right) || !hasUnit(right) ? left || right : right;
          case "/":
            if (showsDate(left) || showsDate(right)) return named("number");
            if (hasUnit(left) && hasUnit(right))
              return named(isCounted || isPrice(node.right) ? "number" : "percent");
            if (showsShare(left) && showsShare(right)) return named("number");
            if (ratio) return named("percent");
            return left || right ? (hasUnit(left) || !right ? left : named("number")) : "";
          case "^":
            return left;
          default:
            return "";
        }
      }
      case "call": {
        const { name, args } = node;
        const given = GIVEN[name];
        if (given !== undefined) return named(given);
        if (name === "YEAR") return "0";
        const [, range, place] = args;
        if (name === "VLOOKUP" && range?.type === "reference" && place?.type === "value") {
          const { sheet, from } = range.reference;
          return codeAt(sheet, from.row ?? 1, (from.column ?? 1) + Number(place.value) - 1);
        }
        const kept = args[KEPT[name] ?? 0] ?? args[0];
        const code = kept ? read(kept) : "";
        if (/^(?:ROUND(?:UP|DOWN)?|INT|TRUNC)$/u.test(name) && code && !showsDate(code)) {
          const places = range === undefined ? 0 : range.type === "value" ? Number(range.value) : null;
          return places === null ? code : withPlaces(code, () => places - (showsShare(code) ? 2 : 0));
        }
        if (name === "SUMPRODUCT") return args.map(read).find(hasUnit) ?? code;
        if (!code && (name === "IF" || name === "IFERROR") && args.length > 1)
          return args.map(read).find(Boolean) ?? "";
        if (/^(?:SUM(?:IFS?)?|SUBTOTAL)$/u.test(name)) return lasting(code);
        return name.startsWith("AVERAGE") && code === named("integer") ? named("number") : code;
      }
      default:
        return "";
    }
  };
  try {
    return read(parseFormula(formula));
  } catch (error) {
    if (error instanceof UnreadFormula) return "";
    throw error;
  }
}
