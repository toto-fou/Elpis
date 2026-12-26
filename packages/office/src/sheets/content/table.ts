// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/table.ts — the table of a sheet composed column by column: values typed, formulas copied down, a format and a look for each, the lists its cells are chosen from. */
import { isEmpty, plainText } from "../../input/fields";
import type { Records } from "../../input/records";
import { x } from "../../ooxml/xml";
import { isFormula, readColumn, readFormat } from "../../text/quantity";
import type { Column } from "../../text/quantity";
import type { CellLook } from "../design/styles";
import { areaText, cellName } from "../formulas/address";
import { Formula } from "../formulas/formula";
import { lastingOver, showsDate } from "../formulas/number-code";
import { dataRows, findColumn } from "../formulas/table";
import type { Content } from "../formulas/values";
import type { Composer } from "./compose";
import type { Draft, DraftTable } from "./draft";
import { asShare, askedFormat, withoutHundred } from "./formats";
import { listOf, mapOf } from "./plan";
import type { Plan } from "./plan";
import { composeTotals } from "./totals";

const HEADER_HEIGHT = 24;
const HEADER_TALL = 36;

/** A column once composed, as its total needs to know it. */
export interface ComposedColumn {
  kind: Column["kind"];
  code: string;
  /** The first of its formulas. */
  formula: string | null;
  /** Formula written with the names of the columns, the same on every row. */
  steady: string | null;
}

/** Whether a formula without a deduced format gives a number rather than a text. */
const isNumeric = (formula: Formula | null): boolean =>
  formula !== null &&
  !/^=(?:IF|IFS|IFERROR|SWITCH|CHOOSE|CONCAT|CONCATENATE|TEXT|TEXTJOIN|LEFT|RIGHT|MID|TRIM|UPPER|LOWER|PROPER|SUBSTITUTE|INDEX|VLOOKUP|HLOOKUP|_xlfn\.\w+)\(|&/u.test(
    formula.text,
  );

/** What a field of the request says of some columns, by the name of each. */
function saidOf(
  composer: Composer,
  { spec, name }: Plan,
  table: DraftTable,
  field: string,
): Map<string, string> {
  const { notes } = composer.setting;
  return new Map(
    Object.entries(mapOf(spec[field])).map(([column, text]) => [
      findColumn(column, table.columns, `sheet '${name}'`, notes),
      plainText(text),
    ]),
  );
}

/** The cells of the column at `index`, from its values or from the formula they share, and the format that suits them. */
function composeColumn(
  composer: Composer,
  plan: Plan,
  table: DraftTable,
  { rows, literal, codes }: Records,
  index: number,
  { template, format }: { template: string | undefined; format: string | undefined },
): ComposedColumn & { contents: Content[] } {
  const { language, notes } = composer.setting;
  const header = table.columns[index] ?? "";
  const sheet = `sheet '${plan.name}'`;
  const where = `${sheet}, column '${header}'`;
  const asked = askedFormat(format, language, where, notes);
  const isShare = asked?.kind === "percent";
  const values = rows.map((row) => row[index]);
  const read = template === undefined ? readColumn(header, values, language, literal) : null;
  let contents: Content[];
  let steady: string | null = null;
  if (read === null) {
    const given = template?.replace(/^\s*=/u, "") ?? "";
    const written = isShare ? withoutHundred(given, where, notes) : given;
    const first = composer.formula(`=${written}`, plan, table, where);
    if (first.isSteady && first.text.includes("[#This Row]")) steady = first.text;
    contents = rows.map((_, r) => first.copy(r, 0));
  } else {
    contents = values.map((value, r) => {
      if (!literal && isFormula(value))
        return composer.formula(value, plan, table, `${sheet}, ${cellName(r + 2, index + 1)}`, r + 2);
      return asked?.kind === "text" && !isEmpty(value) ? plainText(value) : read.read(value);
    });
    if (isShare && read.kind === "number") contents = asShare(contents, where, notes);
  }
  const { kind, code: own, note, doubt } = read ?? { kind: "formula" as const, code: "" };
  const formula = contents.find((content) => content instanceof Formula) ?? null;
  const deduced = formula === null || own ? "" : composer.codeOfResult(formula.text, header, plan);
  for (const said of [note, asked?.note]) if (said) notes.fix(`${where}: ${said}`);
  if (doubt && asked?.kind !== "text") notes.warn(`${where}: ${doubt}`);
  const usual = kind === "formula" && isNumeric(formula) ? (readFormat("number", language)?.code ?? "") : "";
  const code = asked?.code ?? ((codes?.[index] ?? "") || own || deduced || usual);
  const longest = contents.reduce<number>((most, c) => (typeof c === "number" ? Math.max(most, c) : most), 0);
  return { kind, code: lastingOver(code, longest), formula: formula?.text ?? null, steady, contents };
}

/** Where the texts of a column stand: numbers on the right, dates in the middle. */
function alignOf({ kind, code }: ComposedColumn): "left" | "center" | "right" {
  if (["date", "time", "boolean"].includes(kind) || showsDate(code)) return "center";
  return kind === "text" || (kind === "formula" && !code) ? "left" : "right";
}

/** Writes the table of a plan in its sheet: header, rows, total. */
export function composeTable(
  composer: Composer,
  plan: Plan,
  table: DraftTable,
  records: Records,
  draft: Draft,
): void {
  const { theme } = composer.setting;
  const { top } = table.area;
  draft.table = table;
  const formulas = saidOf(composer, plan, table, "formulas");
  const formats = saidOf(composer, plan, table, "formats");
  const rows = records.rows.length > 0 ? records.rows : [records.headers.map(() => null)];
  let before: CellLook = {};
  const composed = table.columns.map((header, i): ComposedColumn => {
    const said = { template: formulas.get(header), format: formats.get(header) };
    const column = composeColumn(composer, plan, table, { ...records, rows }, i, said);
    const { code, contents } = column;
    const align = alignOf(column);
    const isTwin = align === "right" && before.align === "right" && before.code !== code && !before.twin;
    before = {
      bottom: theme.rule,
      middle: true,
      align,
      ...(code ? { code } : {}),
      ...(align === "center" ? {} : { indent: 1 }),
      ...(isTwin ? { twin: true } : {}),
    };
    draft.set(top, i + 1, header, {
      bold: true,
      color: "FFFFFF",
      fill: theme.accent,
      align,
      middle: true,
      wrap: true,
      // Leaves the place of the filter button, on the right.
      ...(align === "center" ? {} : { indent: align === "right" && table.filter ? 2 : 1 }),
    });
    draft.fill(top + 1, i + 1, contents, before);
    return column;
  });
  const isTall = table.columns.some((name) => name.includes(" ") && name.length > 14);
  draft.heights.set(top, isTall ? HEADER_TALL : HEADER_HEIGHT);
  table.fields = composeTotals(composer, plan, table, composed, draft);
  composeChoices(composer, plan, table, draft);
}

/** Lists the cells of a column are chosen from. */
function composeChoices(composer: Composer, { spec, name }: Plan, table: DraftTable, draft: Draft): void {
  const { notes } = composer.setting;
  const where = `sheet '${name}', choices`;
  const { first, last } = dataRows(table);
  for (const [column, values] of Object.entries(mapOf(spec["choices"]))) {
    const at = table.columns.indexOf(findColumn(column, table.columns, where, notes)) + 1;
    const list = listOf(values).map(plainText);
    const text = list.join(",");
    if (text.length > 250 || list.some((value) => value.includes(","))) {
      notes.warn(
        `${where} of '${column}': the list must hold in 250 characters, without commas in its values: skipped`,
      );
      continue;
    }
    const sqref = areaText({ top: first, bottom: last, left: at, right: at });
    const said = x("formula1", null, `"${text.replaceAll('"', '""')}"`);
    draft.validations.push(
      x("dataValidation", { type: "list", allowBlank: 1, showErrorMessage: 1, sqref }, said),
    );
  }
}
