// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/cells/cells.ts — the cells of a sheet: a row is read when it is needed, and written back only when it changed. */
import { OfficeError } from "../../input/error";
import { child, childElements, ensure, put, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { areaText, cellName, cellsIn, COLUMNS_MAX, isInside, readArea, ROWS_MAX } from "../formulas/address";
import type { Area } from "../formulas/address";
import type { CalculatedSheet } from "../formulas/sheet-values";
import { Formula } from "../formulas/formula";
import { showsDate, shownValue } from "../formulas/number-code";
import {
  cellsText,
  encoded,
  plainSheet,
  rowPlaces,
  RowReader,
  rowText,
  sheetBytes,
  splitSheet,
  storedCell,
} from "./row-text";
import type { RowPlace, StoredCell, StoredCells } from "./row-text";
import type { Shift } from "../moves/shift";
import { SHEET_ORDER } from "../order";
import { cellError } from "../formulas/values";
import type { Content, Scalar } from "../formulas/values";
import type { Workbook } from "../workbook";

interface Line {
  /** Where the file has it; null for a new one. */
  place: RowPlace | null;
  /** Its own attributes, once needed. */
  head: string | null;
  cells: StoredCells | null;
  isChanged: boolean;
}
const isFilled = (cell: StoredCell | undefined): boolean =>
  cell !== undefined && (cell.text !== null || cell.formula !== null);
const isHidden = (head: string): boolean => /\shidden="(?:1|true)"/u.test(head);

/** A cell with the formula it holds. */
interface FormulaCell {
  row: number;
  column: number;
  cell: StoredCell;
  formula: Formula;
}

const beyond = (): OfficeError =>
  new OfficeError(`a sheet has ${ROWS_MAX} rows and ${COLUMNS_MAX} columns at most`, {
    code: "too_large",
    fix: "write inside these limits, or in another sheet",
  });

/** A sheet of an open workbook. */
export class SheetCells implements CalculatedSheet {
  readonly book: Workbook;
  private readonly part: string;
  private readonly text: string;
  private readonly reader: RowReader;
  /** The part without its rows. */
  readonly root: XmlElement;
  private lines = new Map<number, Line>();
  private order: number[] | null = null;
  /** The first cell of what each hidden one is merged with. */
  private covered: Map<string, readonly [row: number, column: number]> | null = null;
  private hidden: number[] | null = null;
  private linked = false;
  changed = false;
  /** Whether some of its formulas work cell by cell. */
  hasArrays: boolean;
  /** Whether the file writes some formulas once for several cells. */
  private readonly hasShared: boolean;
  /** Days between the count of the workbook and the usual one. */
  private readonly offset: number;
  columns = 0;
  rows = 0;

  constructor(book: Workbook, part: string) {
    this.book = book;
    this.part = part;
    this.offset = book.isFrom1904 ? 1_462 : 0;
    const text = plainSheet(book.file.text(part));
    this.text = text;
    this.reader = new RowReader(text);
    this.hasArrays = text.includes(' t="array"');
    this.hasShared = text.includes(' t="shared"');
    const { root, start, stop } = splitSheet(text);
    this.root = root;
    ensure(this.root, "sheetData", SHEET_ORDER);
    for (const place of rowPlaces(text, start, stop)) {
      const line: Line = { place, head: null, cells: null, isChanged: false };
      this.lines.set(place.row, line);
      this.measure(place.row, line);
    }
  }

  private measure(row: number, line: Line): void {
    const { cells, place } = line;
    const last =
      cells === null && place !== null && place.columns >= 0
        ? place.columns
        : this.cellsOf(line).findLastIndex(isFilled);
    if (last > 0) this.reach(row, last);
  }

  private cellsOf(line: Line): StoredCells {
    return (line.cells ??= line.place ? this.reader.cells(line.place) : []);
  }

  private headOf(line: Line): string {
    return (line.head ??= line.place ? this.reader.head(line.place) : "");
  }

  /** The line of a row about to change, created when the sheet has none. */
  private lineAt(row: number): StoredCells {
    let line = this.lines.get(row);
    if (line === undefined) {
      if (row > ROWS_MAX) throw beyond();
      line = { place: null, head: "", cells: [], isChanged: true };
      this.lines.set(row, line);
      this.order = null;
    }
    line.isChanged = true;
    this.changed = true;
    this.book.isStale = true;
    return this.cellsOf(line);
  }

  /** The cells of a row, by column. */
  row(row: number): Readonly<StoredCells> {
    const line = this.lines.get(row);
    return line ? this.cellsOf(line) : [];
  }

  cell(row: number, column: number): StoredCell | undefined {
    const line = this.lines.get(row);
    return line && this.cellsOf(line)[column];
  }

  /** Whether a row holds nothing between two columns. */
  isBlank(row: number, left: number, right: number): boolean {
    const cells = this.row(row);
    for (let column = left; column <= right; column++)
      if (isFilled(cells[column]) && (cells[column]?.formula || cells[column]?.text !== "")) return false;
    return true;
  }

  /** Every cell, row by row. */
  *all(): Generator<{ row: number; column: number; cell: StoredCell }> {
    for (const row of this.rowNumbers())
      for (const [column, cell] of this.row(row).entries()) if (cell) yield { row, column, cell };
  }

  /** The cells that have a formula: a row without any is not read. */
  *formulas(): Generator<FormulaCell> {
    this.link();
    yield* this.written();
  }

  /** The formulas that work cell by cell and whose result may take more or fewer cells. */
  growing(): FormulaCell[] {
    if (!this.hasArrays) return [];
    return [...this.formulas()].filter(
      ({ row, column, formula: { array } }) =>
        array?.mark && (array.area === null || (array.area.top === row && array.area.left === column)),
    );
  }

  /** Gives every cell a formula fills that formula: the file has it in the first one only. */
  private link(): void {
    if (this.linked) return;
    this.linked = true;
    if (!this.hasArrays) return;
    for (const { row, column, formula } of [...this.written()])
      if (formula.array?.area?.top === row && formula.array.area.left === column)
        this.occupy(formula, formula.array.area);
  }

  private occupy(formula: Formula, area: Area): void {
    for (const [row, column] of cellsIn(area)) {
      const cell = (this.lineAt(row)[column] ??= this.empty(this.styleOf(area.top, area.left)));
      cell.formula = formula;
    }
    this.reach(area.bottom, area.right);
  }

  private empty(style: number): StoredCell {
    return storedCell(this.book.texts, null, style);
  }

  /** Empties cells, which keep their format. */
  private clear(places: Iterable<[row: number, column: number]>): void {
    for (const [row, column] of places) this.lineAt(row)[column] = this.empty(this.styleOf(row, column));
  }

  /** Makes the sheet as large as what was written in it. */
  private reach(row: number, column: number): void {
    this.rows = Math.max(this.rows, row);
    this.columns = Math.max(this.columns, column);
  }

  /** Gives a formula the cells its result takes; false when it had them already, or when other cells are in the way. */
  resize({ row, column, formula }: FormulaCell, size: { rows: number; columns: number }): boolean {
    const { array } = formula;
    if (array === null) return false;
    const single = { top: row, left: column, bottom: row, right: column };
    const old = array.area ?? single;
    const wanted = { ...single, bottom: row + size.rows - 1, right: column + size.columns - 1 };
    const isFree = [...cellsIn(wanted)].every(([r, c]) => isInside(old, r, c) || this.isBlank(r, c, c));
    const area = isFree ? wanted : single;
    if (areaText(area) === areaText(old)) return false;
    this.clear([...cellsIn(old)].filter(([r, c]) => !isInside(area, r, c)));
    const isSeveral = area.bottom > row || area.right > column;
    this.occupy(formula.over({ ...array, area: isSeveral ? area : null }), area);
    return true;
  }

  private *written(): Generator<FormulaCell> {
    for (const row of this.rowNumbers()) {
      const line = this.lines.get(row);
      if (line?.cells === null && !line.place?.hasFormula) continue;
      for (const [column, cell] of this.row(row).entries())
        if (cell?.formula) yield { row, column, cell, formula: cell.formula };
    }
  }

  /** Rows that have cells, in order. */
  rowNumbers(from = 1, to = Infinity): number[] {
    const order = (this.order ??= [...this.lines.keys()].sort((a, b) => a - b));
    return from <= 1 && to === Infinity ? order : order.filter((row) => row >= from && row <= to);
  }

  /** The stored value: a constant, or the last result of a formula. */
  value(row: number, column: number): Scalar {
    const { type = "", text = null } = this.cell(row, column) ?? {};
    if (text === null) return type === "e" ? cellError("#N/A") : null;
    switch (type) {
      case "s":
        return this.book.texts.text(Number(text));
      case "b":
        return text === "1";
      case "e":
        return cellError(text);
      case "":
        return text === "" ? null : Number(text);
      default:
        return text;
    }
  }

  at(row: number, column: number): Content {
    this.link();
    return this.cell(row, column)?.formula ?? this.value(row, column);
  }

  styleOf(row: number, column: number): number {
    return this.cell(row, column)?.style ?? 0;
  }

  codeOf(row: number, column: number): string {
    return this.book.styles.codeOf(this.styleOf(row, column));
  }

  /** The value as the model should read it, nothing under a merged cell. */
  shown(row: number, column: number): number | string | boolean | null {
    const value = this.value(row, column);
    if (value === null || this.isCovered(row, column)) return null;
    if (typeof value !== "number") return shownValue(value, "");
    const code = this.codeOf(row, column);
    return shownValue(this.offset > 0 && value >= 1 && showsDate(code) ? value + this.offset : value, code);
  }

  /** The cells merged into one, block by block; one may go on to the edge of the sheet. */
  get merged(): Area[] {
    return childElements(child(this.root, "mergeCells")).flatMap(
      (merge) => readArea(merge.attributes["ref"] ?? "") ?? [],
    );
  }

  /** The cell that shows for this one: the first of those it is merged with, else itself. */
  shownBy(row: number, column: number): readonly [row: number, column: number] {
    if (this.covered === null) {
      this.covered = new Map();
      for (const { top, left, ...end } of this.merged) {
        const area = {
          top,
          left,
          bottom: Math.min(end.bottom, this.rows),
          right: Math.min(end.right, this.columns),
        };
        for (const [r, c] of cellsIn(area))
          if (r !== top || c !== left) this.covered.set(cellName(r, c), [top, left]);
      }
    }
    return (this.covered.size > 0 && this.covered.get(cellName(row, column))) || [row, column];
  }

  /** Whether a cell is hidden by one it is merged with. */
  isCovered(row: number, column: number): boolean {
    const [top, left] = this.shownBy(row, column);
    return top !== row || left !== column;
  }

  /** Rows out of sight: those a filter hides, and with `manual` those a person hid. */
  hiddenRows(manual: boolean): number[] {
    const isAny = this.hidden === null && this.text.includes(' hidden="');
    const hidden = (this.hidden ??= !isAny
      ? []
      : this.rowNumbers().filter((row) => {
          const line = this.lines.get(row);
          return line !== undefined && isHidden(this.headOf(line));
        }));
    if (manual || hidden.length === 0) return hidden;
    const tables = this.book.tablesOn(this.part).map(({ part }) => this.book.file.xml(part));
    const filtered = [this.root, ...tables].flatMap((of): Area | Area[] => {
      const filter = child(of, "autoFilter");
      const isUsed = childElements(filter, "filterColumn").length > 0;
      return (isUsed && readArea(filter?.attributes["ref"] ?? "")) || [];
    });
    return hidden.filter((row) => filtered.some(({ top, bottom }) => row > top && row <= bottom));
  }

  /** Frees the cells a formula fills when that formula is replaced; the others cannot be changed one by one. */
  private release(row: number, column: number): void {
    this.link();
    const area = this.cell(row, column)?.formula?.array?.area;
    if (!area) return;
    if (area.top !== row || area.left !== column)
      throw new OfficeError(
        `${cellName(row, column)} is filled by the formula of ${cellName(area.top, area.left)}`,
        {
          code: "invalid_op",
          fix: `change ${cellName(area.top, area.left)}: its result takes ${areaText(area)}`,
        },
      );
    this.clear(cellsIn(area));
  }

  /** Writes a cell; its format stays unless another is given. */
  write(row: number, column: number, content: Content, style = this.styleOf(row, column)): void {
    if (this.hasArrays) this.release(row, column);
    if (content instanceof Formula && content.array) this.hasArrays = true;
    if (column > COLUMNS_MAX) throw beyond();
    const cells = this.lineAt(row);
    const cell = storedCell(this.book.texts, content, style);
    cells[column] = cell;
    if (isFilled(cell)) this.reach(row, column);
  }

  /** Changes the format of a cell, created when it does not exist. */
  restyle(row: number, column: number, style: number): void {
    (this.lineAt(row)[column] ??= this.empty(style)).style = style;
  }

  /** Marks a row whose cells were changed in place. */
  touch(row: number): void {
    this.lineAt(row);
  }

  /** Replaces the formula of a cell of a row by the same one after a move. */
  rewrite(row: number, cell: StoredCell, formula: Formula): void {
    if (cell.formula === formula) return;
    cell.formula = formula;
    this.touch(row);
  }

  /** Stores the result of a formula, or leaves it for Excel to compute. */
  setResult(row: number, cell: StoredCell, result: Scalar | undefined): void {
    const [type, text] = encoded(result, this.book.texts, true);
    if (cell.type === type && cell.text === text) return;
    if (cell.whole)
      cell.whole.children = cell.whole.children.filter((n) => typeof n === "string" || n.name !== "v");
    [cell.type, cell.text] = [type, text];
    this.touch(row);
  }

  /** Gives a row the height and the formats of another between two columns, and the formulas its cells hold. */
  continueRow(from: number, to: number, left: number, right: number): void {
    const model = this.lines.get(from);
    if (model === undefined) return;
    const isNew = !this.lines.has(to);
    const cells = this.lineAt(to);
    const line = this.lines.get(to);
    if (isNew && line) line.head = this.headOf(model).replace(/\shidden="[^"]*"/u, "");
    for (const [column, cell] of this.cellsOf(model).entries()) {
      if (cell === undefined || column < left || column > right) continue;
      const isCopied = !cell.whole && !cell.formula?.array?.area;
      const formula = isCopied ? (cell.formula?.copy(to - from, 0) ?? null) : null;
      cells[column] = { style: cell.style, type: "", text: null, formula, whole: null };
    }
    if (line) this.measure(to, line);
  }

  /** The cells of a row between two columns, to put them elsewhere. */
  take(row: number, left: number, right: number): (StoredCell | undefined)[] {
    return Array.from({ length: right - left + 1 }, (_, i) => this.cell(row, left + i));
  }

  /** Puts cells taken from the row `from`: their formulas follow. */
  give(row: number, left: number, cells: readonly (StoredCell | undefined)[], from: number): void {
    const line = this.lineAt(row);
    for (const [i, cell] of cells.entries())
      line[left + i] = cell && { ...cell, formula: cell.formula?.copy(row - from, 0) ?? null };
  }

  /** Hides a row, or shows it. */
  hide(row: number, isHidden: boolean): void {
    const line = this.lines.get(row);
    if (line === undefined) return;
    line.head = this.headOf(line).replace(/\shidden="[^"]*"/u, "") + (isHidden ? ' hidden="1"' : "");
    this.hidden = null;
    this.touch(row);
  }

  /** Links the sheet to its drawing. */
  linkDrawing(id: string): void {
    put(this.root, x("drawing", { "r:id": id }), SHEET_ORDER);
    this.changed = true;
  }

  /** Moves the cells after rows or columns are inserted or removed. */
  move(shift: Shift): void {
    const lines = new Map<number, Line>();
    this.covered = this.order = this.hidden = null;
    this.rows = this.columns = 0;
    for (const [row, line] of this.lines) {
      const to = shift.axis === "row" ? shift.index(row) : row;
      if (to === null) continue;
      if (to > ROWS_MAX) {
        if (this.cellsOf(line).some(isFilled)) throw beyond();
        continue;
      }
      line.isChanged ||= to !== row;
      if (shift.axis === "column") {
        const cells: StoredCells = [];
        for (const [column, cell] of this.cellsOf(line).entries()) {
          const at = cell && shift.index(column);
          if (at && at > COLUMNS_MAX && isFilled(cell)) throw beyond();
          if (at && at <= COLUMNS_MAX) cells[at] = cell;
        }
        line.cells = cells;
        line.isChanged = true;
      }
      lines.set(to, line);
      this.measure(to, line);
    }
    this.lines = lines;
    this.changed = true;
    this.book.isStale = true;
  }

  bytes(): Uint8Array {
    const dimension = child(this.root, "dimension");
    if (dimension)
      dimension.attributes["ref"] = `A1:${cellName(Math.max(1, this.rows), Math.max(1, this.columns))}`;
    return sheetBytes(this.root, this.lined());
  }

  /** Whether a row goes back as the file has it: a formula shared with rows that change is written in each. */
  private isKept({ place, isChanged }: Line): boolean {
    if (place === null || isChanged) return false;
    const { from, to, hasFormula } = place;
    return !(this.hasShared && hasFormula && this.text.slice(from, to).includes(' t="shared"'));
  }

  /** The text of the rows; those left as they were, side by side in the file, come together. */
  private *lined(): Generator<string> {
    const { text } = this;
    let [from, to] = [0, 0];
    for (const row of this.rowNumbers()) {
      const line = this.lines.get(row);
      if (line === undefined) continue;
      const place = this.isKept(line) ? line.place : null;
      if (place && to > 0 && place.from >= to && !text.slice(to, place.from).trim()) {
        to = place.to;
        continue;
      }
      if (to > 0) yield text.slice(from, to);
      [from, to] = place ? [place.from, place.to] : [0, 0];
      if (!place) yield rowText(row, this.headOf(line), cellsText(row, this.cellsOf(line)));
    }
    if (to > 0) yield text.slice(from, to);
  }
}
