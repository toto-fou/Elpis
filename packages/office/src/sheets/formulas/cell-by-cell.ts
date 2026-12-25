// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/cell-by-cell.ts — operations on single values, repeated for each cell of the blocks they are given. */
import { attempt } from "./argument-values";
import type { Operand } from "./calculator";
import { Block, blockOf, WORK } from "./column";
import type { Effort } from "./column";
import { cellError, operate } from "./values";
import type { Scalar } from "./values";

/** An operation on one value. */
export function onEach(operand: Operand, effort: Effort, change: (value: Scalar) => Scalar): Operand {
  if (!(operand instanceof Block)) return change(operand);
  const { top, bottom } = operand;
  effort.spend(operand.rows * operand.columns * WORK);
  const lists = operand.lists.map((list) => {
    const changed: Scalar[] = [];
    list.each(top, bottom, (value) => changed.push(attempt(() => change(value))));
    return changed;
  });
  return blockOf(lists, effort);
}

/** An operation on two values; a single row or column is repeated along the other block. */
export function onBoth(operator: string, left: Operand, right: Operand, effort: Effort): Operand {
  if (!(left instanceof Block) && !(right instanceof Block)) return operate(operator, left, right);
  const blockFrom = (operand: Operand): Block =>
    operand instanceof Block ? operand : blockOf([[operand]], effort);
  const [a, b] = [blockFrom(left), blockFrom(right)];
  const [rows, columns] = [Math.max(a.rows, b.rows), Math.max(a.columns, b.columns)];
  if ([a, b].some((o) => (o.rows !== 1 && o.rows !== rows) || (o.columns !== 1 && o.columns !== columns)))
    throw cellError("#N/A");
  effort.spend(rows * columns * WORK);
  const reader = (block: Block, column: number): ((row: number) => Scalar) => {
    const { values } = block.list(block.columns === 1 ? 0 : column);
    return (row) => values[block.top + (block.rows === 1 ? 0 : row)] ?? null;
  };
  const results = Array.from({ length: columns }, (_, c) => {
    const [x, y] = [reader(a, c), reader(b, c)];
    return Array.from({ length: rows }, (__, r) => attempt(() => operate(operator, x(r), y(r))));
  });
  return blockOf(results, effort);
}
