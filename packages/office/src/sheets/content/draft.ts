// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/draft.ts — a new sheet before it is written: its cells, its columns of data, what its page needs. */
import type { XmlElement } from "../../ooxml/xml";
import type { CellLook } from "../design/styles";
import type { Calculator } from "../formulas/calculator";
import { Formula } from "../formulas/formula";
import type { CalculatedSheet } from "../formulas/sheet-values";
import type { TableArea } from "../formulas/table";
import type { Content, Scalar } from "../formulas/values";

interface DraftCell {
  content: Content;
  look: CellLook;
  /** Its text may run over the next cells: it does not widen its column. */
  free: boolean;
}
/** The cells of a column of data, one under the other. */
interface Strip {
  top: number;
  contents: readonly Content[];
  look: CellLook;
  /** Look of its long texts. */
  wrapped: CellLook;
}
/** A column of a table of the workbook. */
export interface TableColumn {
  name: string;
  /** Formula every row shares, written with the names of the columns. */
  formula?: string;
  total?: { label: string } | { function: string; formula: string };
}
export interface DraftTable extends TableArea {
  fields: readonly TableColumn[];
  filter: boolean;
}

/** Texts longer than this wrap inside their column of data. */
const LONG_TEXT = 48;

export class Draft implements CalculatedSheet {
  readonly name: string;
  private readonly cells: DraftCell[][] = [];
  private readonly strips: (Strip | undefined)[] = [];
  readonly heights = new Map<number, number>();
  /** Least width asked for a column, in characters. */
  readonly widths = new Map<number, number>();
  readonly conditions: XmlElement[] = [];
  readonly validations: XmlElement[] = [];
  table: DraftTable | null = null;
  /** Holds on one printed page, on its side when asked. */
  onePage = false;
  landscape = false;
  /** Rows after which a printed page ends, for charts beside a table. */
  breaks: readonly number[] = [];
  rows = 0;
  columns = 0;

  constructor(name: string) {
    this.name = name;
  }

  set(row: number, column: number, content: Content, look: CellLook = {}, free = false): void {
    (this.cells[row] ??= [])[column] = { content, look, free };
    this.rows = Math.max(this.rows, row);
    this.columns = Math.max(this.columns, column);
  }

  /** Fills a column of data from a row down. */
  fill(top: number, column: number, contents: readonly Content[], look: CellLook): void {
    this.strips[column] = { top, contents, look, wrapped: { ...look, wrap: true } };
    this.rows = Math.max(this.rows, top + contents.length - 1);
    this.columns = Math.max(this.columns, column);
  }

  private strip(row: number, column: number): Strip | undefined {
    const strip = this.strips[column];
    return strip && row >= strip.top && row < strip.top + strip.contents.length ? strip : undefined;
  }

  at(row: number, column: number): Content {
    const strip = this.strip(row, column);
    return (strip ? strip.contents[row - strip.top] : this.cells[row]?.[column]?.content) ?? null;
  }

  /** What a cell gives: its constant, or the result of its formula; undefined when it is left to Excel. */
  value(row: number, column: number, calculator: Calculator): Scalar | undefined {
    const content = this.at(row, column);
    return content instanceof Formula ? calculator.value(this.name, row, column) : content;
  }

  /** The look of a cell; undefined when the sheet has none there. */
  look(row: number, column: number): CellLook | undefined {
    const strip = this.strip(row, column);
    if (strip === undefined) return this.cells[row]?.[column]?.look;
    const content = strip.contents[row - strip.top];
    return typeof content === "string" && content.length > LONG_TEXT ? strip.wrapped : strip.look;
  }

  isFree(row: number, column: number): boolean {
    return this.cells[row]?.[column]?.free ?? false;
  }
}
