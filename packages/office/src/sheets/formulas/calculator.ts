// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/calculator.ts — computes the formulas of a workbook, each cell once and each column read in place; what it does not follow is left to Excel, never guessed. */
import type { Fields } from "../../input/fields";
import { cellName, COLUMNS_MAX, isInside, ROWS_MAX, TEXT_MOST } from "./address";
import type { Area, Reference } from "./address";
import { attempt, Item, Reading } from "./argument-values";
import { onBoth, onEach } from "./cell-by-cell";
import { Block, blockOf, Effort, WORK } from "./column";
import type { ArrayFormula, Formula } from "./formula";
import { COMPUTED, SAME_AS } from "./functions/index";
import type { Compute, Situation } from "./functions/index";
import { KNOWN, LEFT, RUNNING, SheetValues, UNREAD } from "./sheet-values";
import type { CalculatedSheet } from "./sheet-values";
import { readTableReference, tableCells } from "./table";
import type { TableArea } from "./table";
import { isWide, UnreadFormula } from "./tree";
import type { FormulaNode } from "./tree";
import { CellError, cellError, toNumber } from "./values";
import type { Scalar } from "./values";

/** What formulas are computed from. */
interface CalculatorInput {
  /** The sheet of this name, whatever its case. */
  sheet: (name: string) => CalculatedSheet | undefined;
  tables: readonly TableArea[];
  /** What a defined name stands for, seen from a sheet. */
  name?: (name: string, sheet: string) => Formula | undefined;
  /** Today, as a day number. */
  now: number;
}

export type Operand = Scalar | Block;
/** Formulas nested in one another before the deepest is computed first. */
const NESTED_MAX = 40;
const ERRORS_SHOWN = 20;
const LEFT_TO_EXCEL = new UnreadFormula("depends on a formula left to Excel");

interface Place {
  sheet: SheetValues;
  row: number;
  column: number;
}
/** The cell a formula is computed for, and how far it is from the one it copies. */
export interface Home extends Place {
  down: number;
  right: number;
  /** Whether it works cell by cell on ranges, instead of taking the one of its row. */
  byCell: boolean;
}
class TooDeep extends Error {
  override name = "TooDeep";
  readonly place: Place;
  constructor(place: Place) {
    super("nested too deeply");
    this.place = place;
  }
}

/** The columns and rows a structured reference stands for; the row is that of the formula when `isRow`. */
interface TablePart extends Area {
  sheet: SheetValues;
  isRow: boolean;
}

export class Calculator {
  private readonly input: CalculatorInput;
  readonly effort: Effort;
  private readonly sheets = new Map<string, SheetValues | null>();
  private readonly parts = new Map<string, TablePart>();
  /** What the names stand for, seen from each sheet. */
  private readonly names = new Map<string, Formula | undefined>();
  /** Results of the calls every copy of a formula shares. */
  private readonly shared = new Map<FormulaNode, Operand>();
  /** Results of the formulas that fill several cells. */
  private readonly filled = new Map<Formula, Operand>();
  /** Whether a part of a formula may give several values. */
  private readonly wide = new Map<FormulaNode, boolean>();
  private depth = 0;
  /** Cells whose formula depends on itself. */
  private readonly loops = new Set<string>();
  private readonly errors: string[] = [];
  private left = 0;

  constructor(input: CalculatorInput, effort = new Effort()) {
    this.input = input;
    this.effort = effort;
  }

  private sheet(name: string): SheetValues | null {
    const known = this.sheets.get(name);
    if (known !== undefined) return known;
    const lower = name.toLowerCase();
    const source = lower === name ? this.input.sheet(lower) : undefined;
    const sheet = lower === name ? (source ? new SheetValues(lower, source, this) : null) : this.sheet(lower);
    this.sheets.set(name, sheet);
    return sheet;
  }

  /** Result of a cell; undefined when Excel has to compute it. */
  value(name: string, row: number, column: number): Scalar | undefined {
    const sheet = this.sheet(name);
    if (sheet === null) return null;
    // A long chain is computed from its far end, so that nesting stays shallow.
    const waiting: Place[] = [{ sheet, row, column }];
    for (let at = waiting.at(-1); at; at = waiting.at(-1)) {
      try {
        this.cell(at.sheet, at.row, at.column);
      } catch (error) {
        if (error instanceof TooDeep) {
          const { place } = error;
          const isWaiting = waiting.some(
            (w) => w.sheet === place.sheet && w.row === place.row && w.column === place.column,
          );
          if (!isWaiting) {
            waiting.push(place);
            continue;
          }
        } else if (!(error instanceof UnreadFormula)) throw error;
        at.sheet.of(at.column).states[at.row] = LEFT;
      }
      waiting.pop();
    }
    const cells = sheet.of(column);
    return cells.states[row] === LEFT ? undefined : (cells.values[row] ?? null);
  }

  /** The result to store in a cell; what the model should know of it is kept for the answer. */
  stored(sheet: string, row: number, column: number): Scalar | undefined {
    const result = this.value(sheet, row, column);
    const isLoop = this.loops.size > 0 && this.loops.has(`${row}:${column}:${sheet.toLowerCase()}`);
    const problem = result instanceof CellError ? result.code : isLoop ? "circular reference" : null;
    if (problem !== null) this.errors.push(`${sheet}!${cellName(row, column)}: ${problem}`);
    else if (result === undefined) this.left += 1;
    return result;
  }

  /** What computing the stored cells found. */
  report(): Fields {
    const { errors, left } = this;
    const more = errors.length - ERRORS_SHOWN;
    return {
      ...(errors.length > 0
        ? { formula_errors: [...errors.slice(0, ERRORS_SHOWN), ...(more > 0 ? [`and ${more} more`] : [])] }
        : {}),
      ...(left > 0 ? { left_to_excel: `${left} formula(s) are computed when the file is opened` } : {}),
    };
  }

  /** The value of a cell, its formula computed if it is not yet. */
  cell(sheet: SheetValues, row: number, index: number): Scalar {
    const column = sheet.of(index);
    const state = column.states[row] ?? KNOWN;
    if (state === KNOWN) return column.values[row] ?? null;
    if (state === LEFT) throw LEFT_TO_EXCEL;
    if (state === RUNNING) {
      this.loops.add(`${row}:${index}:${sheet.name}`);
      throw LEFT_TO_EXCEL;
    }
    const formula = column.formulas[row];
    if (formula === undefined) return null;
    if (this.depth >= NESTED_MAX) throw new TooDeep({ sheet, row, column: index });
    column.states[row] = RUNNING;
    this.depth += 1;
    try {
      const value = this.compute(formula, sheet, row, index);
      column.values[row] = value;
      column.states[row] = KNOWN;
      return value;
    } catch (error) {
      column.states[row] = error instanceof UnreadFormula ? LEFT : UNREAD;
      throw error;
    } finally {
      this.depth -= 1;
    }
  }

  private compute(formula: Formula, sheet: SheetValues, row: number, column: number): Scalar {
    this.effort.spend(WORK);
    try {
      const value = this.result(formula, { sheet, row, column }) ?? 0;
      if (typeof value === "string" && value.length > TEXT_MOST) return cellError("#VALUE!");
      return typeof value === "number" ? value + 0 : value;
    } catch (error) {
      if (error instanceof CellError) return error;
      throw error;
    }
  }

  private result(formula: Formula, place: Place): Scalar {
    const { array } = formula;
    if (array === null) {
      const home = { ...place, down: formula.rows, right: formula.columns, byCell: false };
      const value = this.operand(formula.tree, home);
      return value instanceof Block ? value.at(0, 0) : value;
    }
    const value = this.byCell(formula, array, place);
    if (!(value instanceof Block)) return value;
    const { rows, columns } = value;
    if (array.area === null) {
      // It would write over its neighbours.
      if (array.mark && rows * columns > 1) throw cellError("#SPILL!");
      return value.at(0, 0);
    }
    const [row, column] = [place.row - array.area.top, place.column - array.area.left];
    if ((row >= rows && rows > 1) || (column >= columns && columns > 1)) throw cellError("#N/A");
    return value.at(Math.min(row, rows - 1), Math.min(column, columns - 1));
  }

  /** All a formula that works cell by cell gives. */
  private byCell(formula: Formula, { area }: ArrayFormula, place: Place): Operand {
    const known = area && this.filled.get(formula);
    if (known !== null && known !== undefined) return known;
    const at = area ? { ...place, row: area.top, column: area.left } : place;
    const value = this.evaluate(formula.tree, {
      ...at,
      down: formula.rows,
      right: formula.columns,
      byCell: true,
    });
    if (area) this.filled.set(formula, value);
    return value;
  }

  /** How many cells the result of a formula that works cell by cell takes; null when only Excel knows. */
  extent(name: string, row: number, column: number): { rows: number; columns: number } | null {
    const sheet = this.sheet(name);
    const formula = sheet?.of(column).formulas[row];
    if (!sheet || !formula?.array || this.value(name, row, column) === undefined) return null;
    try {
      const value = this.byCell(formula, formula.array, { sheet, row, column });
      return value instanceof Block ? { rows: value.rows, columns: value.columns } : { rows: 1, columns: 1 };
    } catch (error) {
      if (error instanceof CellError) return { rows: 1, columns: 1 };
      throw error;
    }
  }

  /** What a part gives where one value is expected: of a range, the cell on the row or in the column of the formula, unless it works cell by cell. */
  operand(node: FormulaNode, home: Home): Operand {
    const value = this.evaluate(node, home);
    if (home.byCell || !(value instanceof Block) || !value.isRange) return value;
    const { top, left, rows, columns } = value;
    const [row, column] = [home.row - top, home.column - left];
    if (columns === 1 && row >= 0 && row < rows) return value.at(row, 0);
    if (rows === 1 && column >= 0 && column < columns) return value.at(0, column);
    throw cellError("#VALUE!");
  }

  evaluate(node: FormulaNode, home: Home): Operand {
    switch (node.type) {
      case "value":
        return node.value;
      case "error":
        throw cellError(node.code);
      case "list":
        return blockOf(node.columns, this.effort);
      case "reference":
      case "column": {
        const block = this.cells(node, home);
        return block.rows === 1 && block.columns === 1 ? block.at(0, 0) : block;
      }
      case "name": {
        const key = `${home.sheet.name}!${node.name}`;
        const meaning = this.names.get(key) ?? this.input.name?.(node.name, home.sheet.name);
        this.names.set(key, meaning);
        if (meaning === undefined) throw new UnreadFormula(`${node.name} unknown`);
        return this.evaluate(meaning.tree, { ...home, down: 0, right: 0 });
      }
      case "negate":
        return onEach(this.operand(node.of, home), this.effort, (v) => -toNumber(v));
      case "percent":
        return onEach(this.operand(node.of, home), this.effort, (v) => toNumber(v) / 100);
      case "operation":
        return onBoth(
          node.operator,
          this.operand(node.left, home),
          this.operand(node.right, home),
          this.effort,
        );
      case "call":
        return this.call(node, home);
    }
  }

  private call(node: FormulaNode & { type: "call" }, home: Home): Operand {
    const known = node.steady ? this.shared.get(node) : undefined;
    if (known !== undefined) return known;
    if (node.name === "ANCHORARRAY") return this.filledBy(node.args[0], home);
    const compute = COMPUTED[SAME_AS[node.name] ?? node.name];
    if (compute === undefined) throw new UnreadFormula(`${node.name} is computed by Excel`);
    const args = node.args.map((arg, i) => new Reading(this, arg, node.takes[i] ?? "o", home));
    const { row, column } = home;
    const at = { now: this.input.now, row, column, effort: this.effort };
    const finite: Compute = (given) => {
      const found = compute(given, at);
      if (typeof found === "number" && !Number.isFinite(found)) throw cellError("#NUM!");
      return found;
    };
    const result = args.some((a) => a.takes === "o" && a.wide)
      ? this.repeated(finite, args, at)
      : finite(args, at);
    if (result instanceof CellError) throw result;
    if (node.steady) this.shared.set(node, result);
    return result;
  }

  /** A function given several values where it takes one: its result for each of them. */
  private repeated(compute: Compute, args: readonly Reading[], at: Situation): Block {
    const blocks = args.map((a) => (a.takes === "o" || a.takes === "a" ? a.wide : null));
    const most = (of: (block: Block) => number): number =>
      blocks.reduce((n, block) => Math.max(n, block ? of(block) : 1), 1);
    const [rows, columns] = [most((b) => b.rows), most((b) => b.columns)];
    this.effort.spend(rows * columns * WORK);
    const place = { row: 0, column: 0 };
    const each = args.map((a, i) => (blocks[i] ? new Item(blocks[i], place, this.effort) : a));
    return blockOf(
      Array.from({ length: columns }, (_, column) =>
        Array.from({ length: rows }, (__, row) => {
          [place.row, place.column] = [row, column];
          return attempt(() => {
            const result = compute(each, at);
            return result instanceof Block ? result.at(0, 0) : result;
          });
        }),
      ),
      this.effort,
    );
  }

  /** "D2#": all the cells the formula of a cell fills. */
  private filledBy(node: FormulaNode | undefined, home: Home): Operand {
    if (node?.type !== "reference") throw cellError("#REF!");
    const { sheet, top, left } = this.area(node.reference, home);
    const value = this.cell(sheet, top, left);
    const formula = sheet.of(left).formulas[top];
    if (!formula?.array) throw cellError("#REF!");
    return this.filled.get(formula) ?? value;
  }

  isWide(node: FormulaNode): boolean {
    const known = this.wide.get(node) ?? isWide(node);
    this.wide.set(node, known);
    return known;
  }

  /** The cells a reference stands for; none is read yet. */
  cells(node: FormulaNode & { type: "reference" | "column" }, home: Home): Block {
    const { sheet, top, left, bottom, right } =
      node.type === "column" ? this.part(node.text, home) : this.area(node.reference, home);
    return new Block(sheet, top, left, bottom - top + 1, right - left + 1);
  }

  private area({ sheet: name, from, to }: Reference, { sheet: own, down, right: across }: Home): TablePart {
    const sheet = name === null ? own : this.sheet(name);
    if (name && /[[:]/u.test(name)) throw new UnreadFormula("reads another workbook, or several sheets");
    if (sheet === null) throw cellError("#REF!");
    const place = (index: number, isFixed: boolean, by: number, most: number): number => {
      const at = isFixed ? index : index + by;
      if (at < 1 || at > most) throw cellError("#REF!");
      return at;
    };
    const rowOf = (c: Reference["from"], whole: number): number =>
      c.row === null ? whole : place(c.row, c.fixedRow, down, ROWS_MAX);
    const columnOf = (c: Reference["from"], whole: number): number =>
      c.column === null ? whole : place(c.column, c.fixedColumn, across, COLUMNS_MAX);
    const end = to ?? from;
    // Whole rows and columns stop where the sheet does.
    const rows = [rowOf(from, 1), rowOf(end, Math.max(1, sheet.rows))] as const;
    const columns = [columnOf(from, 1), columnOf(end, Math.max(1, sheet.lastColumn))] as const;
    return {
      sheet,
      top: Math.min(...rows),
      bottom: Math.max(...rows),
      left: Math.min(...columns),
      right: Math.max(...columns),
      isRow: false,
    };
  }

  /** Table1[Sales], Table1[@Sales], [@[Unit price]], Table1[[#Totals],[Sales]]. */
  private part(text: string, home: Home): TablePart {
    const known = this.parts.get(text) ?? this.readPart(text, home);
    // Without the name of its table, it depends on where the formula is.
    if (!text.startsWith("[")) this.parts.set(text, known);
    return known.isRow ? { ...known, top: home.row, bottom: home.row } : known;
  }

  private readPart(text: string, home: Home): TablePart {
    const reference = readTableReference(text);
    const name = reference.table.toLowerCase();
    const inTable = ({ sheet, area }: TableArea): boolean =>
      sheet.toLowerCase() === home.sheet.name && isInside(area, home.row, home.column);
    const table = this.input.tables.find((t) => (name ? t.name.toLowerCase() === name : inTable(t)));
    const sheet = table && this.sheet(table.sheet);
    if (!table || !sheet) throw new UnreadFormula(`table ${name || "of the cell"} unknown`);
    const area = tableCells(table, reference, home.row);
    if (area === null) throw cellError("#REF!");
    return { sheet, isRow: reference.rows === "this row", ...area };
  }

  single(operand: Operand): Scalar {
    if (!(operand instanceof Block)) return operand;
    if (operand.rows !== 1 || operand.columns !== 1) throw new UnreadFormula("a range is used as one value");
    return operand.at(0, 0);
  }
}
