// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/table-formula.ts — formulas written with the names of the columns: "=[Revenue]-[Cost]" becomes what Excel stores for each row of the table. */
import { OfficeError } from "../../input/error";
import { fold } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { areaText, isSameName, sheetText } from "./address";
import { taken } from "./function-names";
import { columnReference, findColumn, readTableReference, rowReference, tableCells } from "./table";
import type { TableArea } from "./table";
import { functionName, tokenize } from "./tokens";

/** What a formula needs to know of a table to name its columns. */
type Table = Pick<TableArea, "name" | "sheet" | "columns">;

/** Functions that join or compare the cells of a row, though they take ranges. */
const BY_ROW = new Set(["AND", "OR", "XOR", "CONCAT"]);
/** Whether an argument of a function, which has `count` of them, reads a whole column: SUM([A]) adds the column up, SUM([A],[B]) two cells of the row. */
function readsColumn(name: string, argument: number, count: number): boolean {
  const takes = taken(name, argument);
  if (takes !== "r" || BY_ROW.has(name)) return takes === "n";
  const goesOn = [1, 2, 3].every((n) => taken(name, argument + n) === "r");
  const isAlone = count === argument + 1 && (argument === 0 || taken(name, argument - 1) !== "r");
  return !goesOn || isAlone;
}

/** A formula with its column names made whole, and its own row in place of "{row}"; `own` is the table of the row, null outside a table. */
export function expandNames(
  formula: string,
  own: Table | null,
  tables: readonly Table[],
  row: number,
  where: string,
  notes: Notes,
): string {
  const tokens = tokenize(formula.replaceAll(/\{row\}/giu, String(row)));
  /** Functions around the token, with the place of the argument being read. */
  const around: { name: string; argument: number; count: number }[] = [];
  const countFrom = (from: number): number => {
    let [depth, count] = [0, 1];
    for (const { kind } of tokens.slice(from)) {
      if (kind === "function" || kind === "open") depth += 1;
      if (kind === "close" && --depth === 0) break;
      if (kind === "separator" && depth === 1) count += 1;
    }
    return count;
  };
  let written = "=";
  for (let i = 0; i < tokens.length; i++) {
    const { kind, text } = tokens[i] ?? { kind: "other", text: "" };
    if (kind === "function") around.push({ name: functionName(text), argument: 0, count: countFrom(i) });
    else if (kind === "open") around.push({ name: "", argument: 0, count: 1 });
    else if (kind === "close") around.pop();
    else if (kind === "separator") {
      const inner = around.at(-1);
      if (inner) inner.argument += 1;
    }
    if (kind !== "column") {
      written += text;
      continue;
    }
    const open = text.indexOf("[");
    const given = text.slice(0, open);
    const inside = text.slice(open + 1, -1);
    const table = given
      ? (tables.find((t) => t.name.toLowerCase() === given.toLowerCase()) ??
        tables.find((t) => [fold(t.name), fold(t.sheet)].includes(fold(given))))
      : own;
    // Already complete, as Excel writes it.
    if (inside.includes("[#") || inside.startsWith("#")) {
      written += table ? `${table.name}${text.slice(open)}` : text;
      continue;
    }
    if (table === undefined || table === null)
      throw new OfficeError(
        `${where}: ${given ? `there is no table '${given}'` : `'${text}' names a column outside a table`}`,
        {
          code: "bad_table",
          fix: `write Table[Column]; tables: ${tables.map((t) => t.sheet).join(", ") || "none"}`,
        },
      );
    const isRow = inside.startsWith("@");
    const names = inside
      .replace(/^@/u, "")
      .replace(/^\[|\]$/gu, "")
      .split(/\]\s*:\s*\[/u)
      .map((n) => findColumn(n.trim(), table.columns, where, notes));
    // "[Jan]:[Mar]": the cells of one row from a column to another.
    const next = tokens[i + 2];
    if (tokens[i + 1]?.text === ":" && next?.kind === "column") {
      const name = next.text.slice(next.text.indexOf("[") + 1, -1).replace(/^@?\[?|\]$/gu, "");
      names.push(findColumn(name, table.columns, where, notes));
      i += 2;
    }
    const [first = "", last] = names;
    const inner = around.findLast((f) => f.name !== "");
    const isWhole =
      !isRow &&
      (given !== "" ||
        (last === undefined && inner !== undefined && readsColumn(inner.name, inner.argument, inner.count)));
    written += (isWhole ? columnReference : rowReference)(table.name, first, last);
  }
  return written;
}

/** A formula whose names of columns belong to blocks Excel does not know as tables: each becomes the cells it stands for, seen from `row` of `home`. */
export function namesToCells(
  formula: string,
  blocks: readonly TableArea[],
  home: string,
  row: number,
): string {
  const written = tokenize(formula).map(({ kind, text }) => {
    const block = kind === "column" ? blocks.find((b) => text.startsWith(`${b.name}[`)) : undefined;
    if (block === undefined) return text;
    const reference = readTableReference(text);
    const area = tableCells(block, reference, row);
    if (area === null) return "#REF!";
    const cells = areaText(area, reference.rows !== "this row");
    return isSameName(block.sheet, home) ? cells : `${sheetText(block.sheet)}!${cells}`;
  });
  return `=${written.join("")}`;
}
