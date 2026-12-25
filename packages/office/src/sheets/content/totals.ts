// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/totals.ts — the total row of a table: sums where they mean something, and for a ratio the same formula on the totals. */
import { OfficeError } from "../../input/error";
import { choose, fold, isEmpty, isFields, plainText, unwrapJson } from "../../input/fields";
import { labels } from "../../text/language";
import { isFormula } from "../../text/quantity";
import type { CellLook } from "../design/styles";
import { divisionIn } from "../formulas/division";
import { Formula } from "../formulas/formula";
import { isAmount, lasting, showsClock, showsShare } from "../formulas/number-code";
import { columnNamed, columnReference, findColumn, isRate, readTableReference } from "../formulas/table";
import { tokenize } from "../formulas/tokens";
import type { Composer } from "./compose";
import type { Draft, DraftTable, TableColumn } from "./draft";
import type { Plan } from "./plan";
import type { ComposedColumn } from "./table";

/** Excel's own functions for a total row, by what a person asks. */
const TOTALS = {
  sum: ["somme", "total", "true", "add", "yes", "oui", "all", "tout", "auto", "on"],
  average: ["avg", "mean", "moyenne"],
  count: ["nombre", "nb", "n", "countnums"],
  min: ["minimum"],
  max: ["maximum"],
  none: ["false", "no", "non", "aucun", "blank"],
} as const;
type Total = keyof typeof TOTALS;
/** The first argument of SUBTOTAL for each: hidden rows are left out. */
const SUBTOTALS = { sum: 109, average: 101, count: 103, min: 105, max: 104 };

/** "[X]/SUM([X])": parts that add up to the whole. */
const isPart = (formula: string | null): boolean =>
  formula !== null && /^=(\w+)\[\[#This Row\],(\[.+\])\]\/SUM\(\1\2\)$/u.test(formula);

/** Hours that add up, by their names: those of a clock do not. */
const isDuration = (name: string): boolean =>
  /(?:^|_)(?:heures|hours|durees?|durations?|temps|stunden|dauer|horas|duracion|ore|durata)(?:_|$)/u.test(
    fold(name),
  );

/** Whether the cells of a column add up, by its name and its format: amounts and durations do, prices do not. */
export const addsUp = (name: string, code: string): boolean =>
  !isRate(name) && (isAmount(code) || (showsClock(code) && isDuration(name)));
const isSummed = ({ kind, code }: ComposedColumn, name: string): boolean =>
  kind !== "text" && addsUp(name, code);
/** Whether a column has a least and a greatest value that say something. */
const isMeasured = ({ kind, code }: ComposedColumn): boolean =>
  kind !== "text" && (isAmount(code) || showsShare(code) || showsClock(code));

/** Numbers that keep their meaning beside an operator when the cells of a row give way to totals. */
const NEUTRAL = /^(?:0|1|100|1000)$/u;

/** A quotient on the totals, whose columns have those of `totals`: that of the whole, which neither the sum nor the mean of the quotients is. Null when a column it reads has no such total, or when it reads an amount of one row: "[Hours]/35". */
function quotientOfTotals(
  formula: string,
  { name, columns }: DraftTable,
  totals: readonly (Total | Formula)[],
): Formula | null {
  const total = formula.replaceAll(`${name}[[#This Row],`, `${name}[[#Totals],`);
  const tokens = tokenize(total).filter(({ kind }) => kind !== "space");
  const isOfRow = tokens.some(
    ({ kind, text }, i) =>
      kind === "number" &&
      !NEUTRAL.test(text) &&
      [tokens[i - 1], tokens[i + 1]].some((beside) => beside?.kind === "operator"),
  );
  if (isOfRow) return null;
  const read = tokens
    .filter(({ kind }) => kind === "column")
    .map(({ text }) => readTableReference(text))
    .flatMap((reference) => (reference.rows === "totals" ? reference.columns : []));
  const [first, ...others] = read.map((column) => totals[columns.indexOf(column)]);
  const isWhole =
    (first === "sum" || first === "average") &&
    others.every((other) => other === first) &&
    tokens.every(({ kind }) => kind !== "reference");
  return isWhole ? new Formula(total) : null;
}

/** What the request asks of the total of some columns, by the name of each, and of the others. */
function askedTotals(
  composer: Composer,
  plan: Plan,
  table: DraftTable,
): { totals: Map<string, Total | Formula>; others: Total } {
  const { notes } = composer.setting;
  const where = `sheet '${plan.name}', totals`;
  const given = unwrapJson(plan.spec["totals"]);
  const isColumn =
    typeof given === "string" &&
    !Object.entries(TOTALS).some((names) => names.flat().includes(fold(given))) &&
    columnNamed(given, table.columns) !== undefined;
  const asked = isColumn ? [given] : given;
  const totalOf = (how: unknown): Total => {
    const total = isEmpty(how) ? "sum" : choose(how, TOTALS, notes, where);
    if (total !== null) return total;
    throw new OfficeError(`${where}: '${plainText(how)}' is not a total`, {
      code: "bad_total",
      fix: `one of ${Object.keys(TOTALS).join(", ")}, or a formula: "=MEDIAN(${table.name}[Column])"`,
    });
  };
  const named: [string, unknown][] = Array.isArray(asked)
    ? asked.map((column) => [plainText(column), "sum"])
    : isFields(asked)
      ? Object.entries(asked)
      : [];
  const totals = [...Object.entries(plan.totals ?? {}), ...named].map(
    ([column, how]): [string, Total | Formula] => {
      const name = findColumn(column, table.columns, where, notes);
      return isFormula(how)
        ? [name, composer.formula(how, plan, table, `${where} '${name}'`)]
        : [name, totalOf(how)];
    },
  );
  const others = named.length > 0 ? "none" : typeof asked === "string" ? totalOf(asked) : "sum";
  return { totals: new Map(totals), others };
}

/** Writes the total row, when the table has one; returns the columns as the table describes them. */
export function composeTotals(
  composer: Composer,
  plan: Plan,
  table: DraftTable,
  composed: readonly ComposedColumn[],
  draft: Draft,
): TableColumn[] {
  const { theme, language, notes } = composer.setting;
  const { totals, others } = askedTotals(composer, plan, table);
  const row = table.area.bottom;
  const divided = composed.map(({ formula }) => {
    const division = formula && divisionIn(formula, (column) => table.columns[column - 1] ?? "");
    return division && !division.addsUp ? division : null;
  });
  const hows = composed.map((own, i): Total | Formula => {
    const name = table.columns[i] ?? "";
    const asked = totals.get(name);
    if (asked !== undefined) return asked;
    if (others === "min" || others === "max") return isMeasured(own) ? others : "none";
    return (isSummed(own, name) && !divided[i]) || isPart(own.steady) ? others : "none";
  });
  let isLabelled = false;
  return composed.map((own, i) => {
    const name = table.columns[i] ?? "";
    const { steady } = own;
    // Excel fills the rows added to the table with this formula.
    const field: TableColumn = { name, ...(steady ? { formula: steady } : {}) };
    if (!table.totals) return field;
    const how = hows[i] ?? "none";
    const look: CellLook = {
      ...draft.look(row - 1, i + 1),
      ...(how === "count" ? { code: "0" } : {}),
      ...(how === "sum" || how instanceof Formula ? { code: lasting(own.code) } : {}),
      wrap: false,
      bold: true,
      fill: theme.accentFaint,
      top: theme.accent,
      bottom: theme.accent,
    };
    if (how !== "none" && !(how instanceof Formula)) {
      const formula = `=SUBTOTAL(${SUBTOTALS[how]},${columnReference(table.name, name)})`;
      draft.set(row, i + 1, new Formula(formula), look);
      return { ...field, total: { function: how, formula } };
    }
    const isAdded = others === "sum" || others === "average";
    const isQuotient = !totals.has(name) && divided[i]?.isPlain && (isAdded || showsShare(own.code));
    const quotient = isQuotient && steady ? quotientOfTotals(steady, table, hows) : null;
    if (divided[i] && isAdded && isSummed(own, name))
      notes.fix(
        `sheet '${plan.name}', column '${name}': ${quotient ? "its total is the quotient of the totals" : "a quotient, it has no total"}; for the sum of its cells, name it in totals with the other columns to add`,
      );
    const custom = how instanceof Formula ? how : quotient;
    if (custom !== null) {
      draft.set(row, i + 1, custom, look);
      return { ...field, total: { function: "custom", formula: custom.text } };
    }
    const label = !isLabelled && (own.kind === "text" || i === 0) ? labels(language).total : null;
    isLabelled ||= label !== null;
    draft.set(row, i + 1, label, look);
    return label === null ? field : { ...field, total: { label } };
  });
}
