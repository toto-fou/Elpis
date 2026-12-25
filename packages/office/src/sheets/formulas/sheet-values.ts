// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/sheet-values.ts — the values of a sheet while it is computed, column by column: each knows which of its cells are done. */
import { ColumnValues } from "./column";
import type { BlockSource, Effort } from "./column";
import type { Calculator } from "./calculator";
import { Formula } from "./formula";
import type { Content, Scalar } from "./values";

/** A sheet as the computation sees it. */
export interface CalculatedSheet {
  /** What a cell holds; null when it is empty. */
  at: (row: number, column: number) => Content;
  rows: number;
  columns: number;
  /** Rows out of sight: those a filter hides, and with `manual` those a person hid. */
  hiddenRows?: (manual: boolean) => readonly number[];
}
/** What is known of a cell. */
export const [UNREAD, KNOWN, RUNNING, LEFT] = [0, 1, 2, 3];

class SheetColumn extends ColumnValues {
  readonly states: Uint8Array;
  readonly formulas: (Formula | undefined)[] = [];
  /** Rows between which every cell is known. */
  from = 1;
  to = 0;
  /** Rows of its subtotals. */
  subtotals: number[] | null = null;

  constructor(rows: number, effort: Effort) {
    super(new Array<Scalar>(rows + 1).fill(null), effort);
    this.states = new Uint8Array(rows + 1).fill(KNOWN);
  }
}

/** The values of a sheet, column by column. */
export class SheetValues implements BlockSource {
  readonly isSheet = true;
  readonly name: string;
  readonly rows: number;
  readonly lastColumn: number;
  private readonly source: CalculatedSheet;
  private readonly calculator: Calculator;
  private readonly known: SheetColumn[] = [];

  constructor(name: string, source: CalculatedSheet, calculator: Calculator) {
    this.name = name;
    this.source = source;
    this.calculator = calculator;
    this.rows = source.rows;
    this.lastColumn = source.columns;
  }

  /** A column, its constants read and its formulas listed. */
  of(index: number): SheetColumn {
    const known = this.known[index];
    if (known) return known;
    const column = new SheetColumn(this.rows, this.calculator.effort);
    this.known[index] = column;
    let computed = false;
    for (let row = 1; row <= this.rows; row++) {
      const content = this.source.at(row, index);
      if (content instanceof Formula) {
        column.formulas[row] = content;
        column.states[row] = UNREAD;
        computed = true;
      } else if (content !== null) column.values[row] = content;
    }
    if (!computed) column.to = this.rows;
    return column;
  }

  cell(row: number, column: number): Scalar {
    return this.calculator.cell(this, row, column);
  }

  column(index: number, top: number, bottom: number): SheetColumn {
    const column = this.of(index);
    const last = Math.min(bottom, this.rows);
    if (top >= column.from && last <= column.to) return column;
    // A stretch already computed is extended rather than looked at again.
    const isNext = top >= column.from && top <= column.to + 1;
    for (let row = isNext ? column.to + 1 : top; row <= last; row++)
      if (column.states[row] !== KNOWN) this.calculator.cell(this, row, index);
    if (!isNext) column.from = top;
    column.to = last;
    return column;
  }

  leftOut(index: number, top: number, bottom: number, manual: boolean): ReadonlySet<number> {
    const column = this.of(index);
    column.subtotals ??= [...column.formulas.entries()].flatMap(([row, formula]) =>
      formula && /\b(?:SUBTOTAL|AGGREGATE)\(/iu.test(formula.origin.text) ? [row] : [],
    );
    const hidden = this.source.hiddenRows?.(manual) ?? [];
    return new Set([...column.subtotals, ...hidden].filter((row) => row >= top && row <= bottom));
  }
}
