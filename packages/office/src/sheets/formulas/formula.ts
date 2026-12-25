// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/formula.ts — a formula as a cell holds it: its copies and its moves with the cells it reads share what is worked out once. */
import { escapeText } from "../../ooxml/xml";
import { isFixed, isSameCorner, movedReference, readReference, referenceText } from "./address";
import type { Area, Reference } from "./address";
import { parseFormula } from "./parser";
import { tokenize } from "./tokens";
import { UnreadFormula } from "./tree";
import type { FormulaNode } from "./tree";

/** A formula is cut into its references, the names of columns it reads, and the text between them. */
interface Piece {
  text: string;
  isColumn: boolean;
  reference: Reference | null;
}

function piecesOf(formula: string): Piece[] {
  const pieces: Piece[] = [{ text: "=", isColumn: false, reference: null }];
  for (const { kind, text } of tokenize(formula)) {
    const reference = kind === "reference" ? readReference(text) : null;
    const isColumn = kind === "column";
    const last = pieces.at(-1);
    if (last && !isColumn && reference === null && !last.isColumn && last.reference === null)
      last.text += text;
    else pieces.push({ text, isColumn, reference });
  }
  return pieces;
}

/** What makes a formula work cell by cell on ranges. */
export interface ArrayFormula {
  /** The cells it fills; null when it fills its own only. */
  area: Area | null;
  /** Its mark in the file when the cells it fills follow its result; "" for an older one, whose cells are set. */
  mark: string;
}

/** A formula as a cell stores it, "=" included: a text that only looks like one stays a text. Its copies share what is worked out of it. */
export class Formula {
  private written: string | null;
  /** The formula this one copies, so many rows down and columns to the right. */
  readonly origin: Formula;
  readonly rows: number;
  readonly columns: number;
  readonly array: ArrayFormula | null;
  private escaped: string | null = null;
  private cut: Piece[] | null = null;
  private parsed: FormulaNode | UnreadFormula | null = null;
  private steady: boolean | null = null;

  constructor(
    text: string | null,
    origin: Formula | null = null,
    rows = 0,
    columns = 0,
    array: ArrayFormula | null = origin?.array ?? null,
  ) {
    this.written = text;
    this.origin = origin ?? this;
    this.rows = rows;
    this.columns = columns;
    this.array = array;
  }

  /** The same formula, worked out cell by cell to fill an area. */
  over(array: ArrayFormula): Formula {
    return new Formula(this.text, null, 0, 0, array);
  }

  private get pieces(): readonly Piece[] {
    const { origin } = this;
    return (origin.cut ??= piecesOf(origin.text));
  }

  /** A reference of the origin as this copy reads it. */
  private seen(reference: Reference): Reference | null {
    return this.origin === this ? reference : movedReference(reference, this.rows, this.columns);
  }

  get text(): string {
    if (this.written !== null) return this.written;
    let text = "";
    for (const piece of this.pieces) {
      const reference = piece.reference && this.seen(piece.reference);
      text += piece.reference === null ? piece.text : reference ? referenceText(reference) : "#REF!";
    }
    return (this.written = text);
  }

  /** Its text as the file holds it. */
  get stored(): string {
    return this.origin === this
      ? (this.escaped ??= escapeText(this.text.slice(1)))
      : escapeText(this.text.slice(1));
  }

  /** Whether it reads the same in every cell. */
  get isSteady(): boolean {
    const { origin } = this;
    return (origin.steady ??= this.pieces.every((p) => p.reference === null || isFixed(p.reference)));
  }

  /** What it reads, by reference. */
  get references(): Reference[] {
    return this.pieces.flatMap((p) => (p.reference && this.seen(p.reference)) ?? []);
  }

  /** The formula of a cell so many rows down and columns to the right: only what has no "$" follows. */
  copy(rows: number, columns: number): Formula {
    if (this.isSteady || (rows === 0 && columns === 0)) return this;
    return new Formula(null, this.origin, this.rows + rows, this.columns + columns);
  }

  is(other: Formula): boolean {
    const { origin, rows, columns } = this;
    if (this === other) return true;
    if (origin === other.origin) return rows === other.rows && columns === other.columns;
    return this.text === other.text;
  }

  /** The formula with its references passed through `change` (null: it cannot follow, #REF! is left) and its names of columns through `rename`. */
  map(change: (reference: Reference) => Reference | null, rename?: (column: string) => string): Formula {
    const { pieces } = this;
    let isSame = true;
    const changed = pieces.map((piece): string | Reference | null => {
      if (piece.reference === null) {
        const text = piece.isColumn && rename ? rename(piece.text) : piece.text;
        isSame &&= text === piece.text;
        return text;
      }
      const before = this.seen(piece.reference);
      const after = before && change(before);
      isSame &&= after === before;
      return after;
    });
    if (isSame) return this;
    return (
      this.elsewhere(changed) ??
      new Formula(
        changed.map((c) => (c === null ? "#REF!" : typeof c === "string" ? c : referenceText(c))).join(""),
        null,
        0,
        0,
        this.array,
      )
    );
  }

  /** The copy of the origin that reads what is given; null when it is none of them. */
  private elsewhere(wanted: readonly (string | Reference | null)[]): Formula | null {
    const { pieces, origin } = this;
    let [rows, columns] = [this.rows, this.columns];
    for (const [i, { reference }] of pieces.entries()) {
      const given = wanted[i];
      if (reference === null || typeof given !== "object" || given === null) continue;
      const { from, to } = reference;
      for (const [a, b] of [
        [from, given.from],
        [to, given.to],
      ] as const) {
        if (a?.row != null && b?.row != null && !a.fixedRow) rows = b.row - a.row;
        if (a?.column != null && b?.column != null && !a.fixedColumn) columns = b.column - a.column;
      }
    }
    const isCopy = pieces.every(({ reference, text }, i) => {
      const given = wanted[i];
      if (reference === null || typeof given !== "object") return given === text;
      const there = movedReference(reference, rows, columns);
      return (
        there !== null &&
        given !== null &&
        there.sheet === given.sheet &&
        isSameCorner(there.from, given.from) &&
        isSameCorner(there.to, given.to)
      );
    });
    return isCopy ? new Formula(null, origin, rows, columns) : null;
  }

  /** The tree of the formula it copies, its references left where they are written there. */
  get tree(): FormulaNode {
    const { origin } = this;
    if (origin.parsed === null)
      try {
        origin.parsed = parseFormula(origin.text);
      } catch (error) {
        if (!(error instanceof UnreadFormula)) throw error;
        origin.parsed = error;
      }
    if (origin.parsed instanceof UnreadFormula) throw origin.parsed;
    return origin.parsed;
  }
}
