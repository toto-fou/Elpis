// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/argument-values.ts — the arguments of a function while it is computed: read when it asks for them, or one value at a time when it is repeated. */
import type { Calculator, Home, Operand } from "./calculator";
import { Block, blockOf } from "./column";
import type { Effort } from "./column";
import type { Taken } from "./function-names";
import type { Argument } from "./functions/arguments";
import type { FormulaNode } from "./tree";
import { CellError, cellError } from "./values";
import type { Scalar } from "./values";

/** An argument of a function, computed when it is asked for. */
export class Reading implements Argument {
  readonly takes: Taken;
  private readonly calculator: Calculator;
  private readonly node: FormulaNode;
  private readonly home: Home;
  private known: Operand | undefined;

  constructor(calculator: Calculator, node: FormulaNode, takes: Taken, home: Home) {
    this.calculator = calculator;
    this.node = node;
    this.takes = takes;
    this.home = takes === "n" && !home.byCell ? { ...home, byCell: true } : home;
  }

  get given(): boolean {
    return !(this.node.type === "value" && this.node.value === null);
  }

  private get operand(): Operand {
    const { calculator, node, home } = this;
    return (this.known ??=
      this.takes === "o" ? calculator.operand(node, home) : calculator.evaluate(node, home));
  }

  get isBlock(): boolean {
    const { node } = this;
    if (node.type === "reference" || node.type === "column") return true;
    return node.type !== "value" && this.operand instanceof Block;
  }

  /** Its values when it has several; null when it has one, or an error. */
  get wide(): Block | null {
    if (!this.calculator.isWide(this.node)) return null;
    try {
      const { operand } = this;
      return operand instanceof Block && operand.rows * operand.columns > 1 ? operand : null;
    } catch (error) {
      if (error instanceof CellError) return null;
      throw error;
    }
  }

  value(): Scalar {
    return this.calculator.single(this.operand);
  }

  any(): Operand {
    return this.operand;
  }

  block(): Block {
    const { node, home, calculator } = this;
    if (node.type === "reference" || node.type === "column") return calculator.cells(node, home);
    const { operand } = this;
    return operand instanceof Block ? operand : blockOf([[operand]], calculator.effort);
  }
}

/** One value of an argument that has several: a row or a column alone serves for all of them. */
export class Item implements Argument {
  readonly given = true;
  readonly isBlock = false;
  private readonly values: Block;
  private readonly place: { row: number; column: number };
  private readonly effort: Effort;

  constructor(values: Block, place: { row: number; column: number }, effort: Effort) {
    this.values = values;
    this.place = place;
    this.effort = effort;
  }

  value(): Scalar {
    const { rows, columns } = this.values;
    const [row, column] = [rows === 1 ? 0 : this.place.row, columns === 1 ? 0 : this.place.column];
    if (row >= rows || column >= columns) throw cellError("#N/A");
    return this.values.at(row, column);
  }

  any(): Scalar {
    return this.value();
  }

  block(): Block {
    return blockOf([[this.value()]], this.effort);
  }
}

/** A value, or the error Excel would leave in its place. */
export function attempt(compute: () => Scalar): Scalar {
  try {
    return compute();
  } catch (error) {
    if (error instanceof CellError) return error;
    throw error;
  }
}
