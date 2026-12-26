// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/tree.ts — the tree of a formula, and what it tells without being computed: whether it is worked out cell by cell on ranges, whether its copies read the same. */
import { isFixed } from "./address";
import type { Reference } from "./address";
import { fillsCells } from "./function-names";
import type { Taken } from "./function-names";

export type FormulaNode =
  | { type: "value"; value: number | string | boolean | null }
  | { type: "error"; code: string }
  /** Values written in the formula, column by column: {1,2;3,4}. */
  | { type: "list"; columns: (number | string | boolean)[][] }
  | { type: "reference"; reference: Reference }
  | { type: "column"; text: string }
  | { type: "name"; name: string }
  /** `steady`: it gives the same result in every copy of the formula. */
  | { type: "call"; name: string; args: FormulaNode[]; takes: Taken[]; steady: boolean }
  | { type: "operation"; operator: string; left: FormulaNode; right: FormulaNode }
  | { type: "negate" | "percent"; of: FormulaNode };

/** The parts of a node, none for a value or what is read from cells. */
function partsOf(node: FormulaNode): readonly FormulaNode[] {
  switch (node.type) {
    case "operation":
      return [node.left, node.right];
    case "negate":
    case "percent":
      return [node.of];
    case "call":
      return node.args;
    default:
      return [];
  }
}

/** A formula this reader does not follow (intersections, functions of its own): left to Excel. */
export class UnreadFormula extends Error {
  override name = "UnreadFormula";
}

/** Whether a part of a formula reads the same cells in every copy of it. */
export function isSteady(node: FormulaNode): boolean {
  switch (node.type) {
    case "reference":
      return isFixed(node.reference);
    case "column":
      return !/^\[|\[@|#This Row/iu.test(node.text);
    case "call":
      return node.steady;
    default:
      return partsOf(node).every(isSteady);
  }
}

/** Whether a defined name stands for several cells. */
type NamesRange = (name: string) => boolean;

const isBlock = ({ from, to }: Reference): boolean =>
  to !== null &&
  (from.row === null || from.column === null || from.row !== to.row || from.column !== to.column);
/** "[@Sales]" and "[[#Totals],[Sales]]" are one cell. */
const isColumn = (text: string): boolean =>
  text.includes("]:[") || !/\[@|\[#(?:This Row|Totals|Headers)\]/iu.test(text);

/** Whether a part of a formula stands for a range of cells. */
function isRange(node: FormulaNode, names: NamesRange): boolean {
  switch (node.type) {
    case "reference":
      return isBlock(node.reference);
    case "column":
      return isColumn(node.text);
    case "name":
      return names(node.name);
    case "call":
      return node.args.some((arg, i) => node.takes[i] === "a" && isRange(arg, names));
    default:
      return false;
  }
}

/** Whether a formula uses a range where one value is expected: Excel then takes the cell of its own row, unless the formula works cell by cell, as `inside` SUMPRODUCT. */
export function readsPlace(node: FormulaNode, names: NamesRange = () => true, inside = false): boolean {
  const asValue = (part: FormulaNode): boolean =>
    (!inside && isRange(part, names)) || readsPlace(part, names, inside);
  if (node.type !== "call") return partsOf(node).some(asValue);
  return node.args.some((arg, i) => {
    const takes = node.takes[i];
    if (takes !== "o") return readsPlace(arg, names, inside || takes === "n");
    // IF and its kind choose once, even inside SUMPRODUCT.
    return inside && node.takes.includes("a") ? isWide(arg, names) : asValue(arg);
  });
}

/** Whether a part of a formula may give several values. */
export function isWide(node: FormulaNode, names: NamesRange = () => true): boolean {
  if (node.type === "list" || isRange(node, names)) return true;
  if (node.type !== "call") return partsOf(node).some((part) => isWide(part, names));
  const [, , found] = node.args;
  const isRow = found?.type === "reference" && found.reference.from.column !== found.reference.to?.column;
  return (
    fillsCells(node.name) ||
    // The numbers of the rows of a range.
    (["ROW", "COLUMN"].includes(node.name) && node.args.some((arg) => isRange(arg, names))) ||
    (node.name === "XLOOKUP" && isRow && found.reference.to !== null) ||
    node.args.some((arg, i) => ["o", "a"].includes(node.takes[i] ?? "o") && isWide(arg, names))
  );
}

/** Whether a function that fills several cells is anywhere in a formula. */
const fills = (node: FormulaNode): boolean =>
  (node.type === "call" && fillsCells(node.name)) || partsOf(node).some(fills);

/** Whether a formula must be stored as one that works cell by cell to give what it says. */
export const worksByCell = (tree: FormulaNode, names: NamesRange): boolean =>
  isWide(tree, names) || readsPlace(tree, names) || fills(tree);
