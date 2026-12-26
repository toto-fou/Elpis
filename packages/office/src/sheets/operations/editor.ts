// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/operations/editor.ts — what every change to a workbook relies on: its blocks of data, a value written as a person would type it, formulas in the names of columns, all its texts. */
import type { Theme } from "../../design/theme";
import type { Context } from "../../input/context";
import { OfficeError } from "../../input/error";
import { isEmpty, isFields, plainText } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { operationOn } from "../../input/operations";
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, descendants, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { rewriteDrawn } from "../../text/drawn";
import type { Language } from "../../text/language";
import { momentSerial } from "../../text/number";
import type { Rewritable } from "../../text/operations";
import { asWritten, groupSign, isFormula, readColumn, readQuantity } from "../../text/quantity";
import type { Change } from "../../text/replace";
import type { SheetCells } from "../cells/cells";
import { askedFormat } from "../content/formats";
import { blocksOf } from "../cells/region";
import type { Place, Region } from "../cells/region";
import { mapFormulas } from "../moves/map-formulas";
import { cellName, isInside, isSameName } from "../formulas/address";
import { Effort } from "../formulas/column";
import { normalizeFormula } from "../formulas/normalize";
import type { Formula } from "../formulas/formula";
import { asPart, lastingOver, readLimit, showsDate } from "../formulas/number-code";
import { resultCode } from "../formulas/result-code";
import { columnReference, dataRows } from "../formulas/table";
import { expandNames, namesToCells } from "../formulas/table-formula";
import type { Content } from "../formulas/values";
import type { SheetEntry, Workbook } from "../workbook";

/** What a sheet writes on its printed pages. */
const PRINTED = ["oddHeader", "oddFooter", "evenHeader", "evenFooter", "firstHeader", "firstFooter"];

export class Editor implements Rewritable {
  readonly book: Workbook;
  readonly file: OfficePackage;
  readonly theme: Theme;
  readonly language: Language;
  readonly notes: Notes;
  readonly context: Context;
  readonly beyond = "numbers and formulas are changed with set";
  /** The sheets that changed, by their part. */
  readonly touched = new Set<string>();
  private known: Region[] | undefined;
  /** What the operations of a request may compute between them. */
  private readonly effort = new Effort();

  constructor(book: Workbook, theme: Theme, language: Language, notes: Notes, context: Context) {
    this.book = book;
    this.file = book.file;
    this.theme = theme;
    this.language = language;
    this.notes = notes;
    this.context = context;
  }

  /** Tables and blocks of data, until something moves them. */
  get blocks(): Region[] {
    return (this.known ??= blocksOf(this.book));
  }

  /** Something moved: the blocks of data are to be found again. */
  forget(): void {
    this.known = undefined;
  }

  /** The cells of a sheet that is about to change. */
  open(entry: SheetEntry): SheetCells {
    this.touched.add(entry.part);
    const cells = this.book.cells(entry);
    if (/^(?:1|true)$/u.test(child(cells.root, "sheetProtection")?.attributes["sheet"] ?? ""))
      this.notes.warn(`sheet '${entry.name}' is protected: its author may not want these changes`);
    return cells;
  }

  /** The number a text says: "1 200 €", "12 %". */
  quantity(text: string): number | null {
    return readQuantity(text, groupSign([text], this.language))?.value ?? null;
  }

  /** A formula as it is stored in a row of a sheet: names of columns are understood in any block of data. */
  formula(text: string, sheet: string, row: number, where: string): Formula {
    const { blocks, book, notes } = this;
    const own = blocks.find((b) => b.sheet === sheet && row > b.area.top && row <= b.area.bottom) ?? null;
    const named = expandNames(text, own, blocks, row, where, notes);
    const plain = namesToCells(
      named,
      blocks.filter((b) => b.part === null),
      sheet,
      row,
    );
    return book.formula(normalizeFormula(plain, where, { ...book.scope, notes }));
  }

  /** Makes sure the formulas of these columns show what they give now, before they are read; false when Excel alone can tell. */
  isComputed(
    { region, cells }: Pick<Place, "cells"> & { region: Region },
    names: readonly string[],
  ): boolean {
    const { first, last } = dataRows(region);
    const columns = names.map((name) => region.area.left + region.columns.indexOf(name));
    const computed = cells
      .rowNumbers(first, last)
      .flatMap((row) => columns.map((column) => cells.cell(row, column)))
      .filter((cell) => cell?.formula);
    const isUnknown = (): boolean => computed.some((cell) => cell?.text === null);
    if (computed.length > 0 && (this.book.isStale || isUnknown()))
      this.book.recalculate(momentSerial(this.context.now), this.effort);
    return !isUnknown();
  }

  /** The format a request names; one that is not understood is said. */
  format(given: unknown, where: string): string | null {
    const asked = askedFormat(given, this.language, where, this.notes);
    if (asked?.note) this.notes.fix(`${where}: ${asked.note}`);
    return asked?.code ?? null;
  }

  /** The format that suits what a formula computes, from the cells it reads. */
  codeOf(formula: Formula, name: string, entry: SheetEntry): string {
    const { book, language } = this;
    const codeAt = (sheet: string | null, row: number, column: number): string =>
      book.cellsOf(sheet ?? entry.name)?.codeOf(row, column) ?? "";
    return resultCode(formula.text, name, codeAt, book.tables, language);
  }

  /** Writes a value as a person would type it: "1 200 €" in a column of amounts is a number, a date follows the format of its cell. */
  write(
    entry: SheetEntry,
    row: number,
    column: number,
    value: unknown,
    where: string,
    format: string | null = null,
  ): void {
    const cells = this.open(entry);
    const { styles } = this.book;
    const at = `${where} ${cellName(row, column)}`;
    if (isFields(value))
      throw new OfficeError(`${at}: an object is not a value`, {
        code: "invalid_op",
        fix: "give a text, a number, true, false or null",
      });
    if (cells.isCovered(row, column))
      this.notes.warn(`${at} is hidden by the cell it is merged with: its value does not show`);
    const told = (note: string): void => {
      this.notes.fix(`${at}: ${note}`);
    };
    const base = cells.styleOf(row, column);
    let style = format === null ? base : styles.index({ code: format }, base);
    const code = styles.codeOf(style);
    const header = this.renameHeader(entry, row, column, value);
    let content: Content;
    if (header !== null) content = header;
    else if (isFormula(value)) {
      const formula = this.formula(value, entry.name, row, at);
      content = formula;
      const deduced = code === "General" ? this.codeOf(formula, "", entry) : "";
      if (deduced && deduced !== "General") style = styles.index({ code: deduced }, style);
    } else if (typeof value === "string" && code !== "@") {
      // "2026-07" among dates is the first of the month.
      const day = /^\d{4}-\d{1,2}$/u.test(value.trim()) ? `${value.trim()}-01` : value;
      if (showsDate(code)) content = readLimit(day, code, this.language, told) ?? asWritten(value);
      else if (code === "General") {
        const read = readColumn("", [value], this.language);
        // "VRAI" is a value among those that are true or false, a text elsewhere.
        const isTruth = [row, row - 1].some((r) => r > 0 && typeof cells.value(r, column) === "boolean");
        content = read.kind === "boolean" && !isTruth ? asWritten(value) : read.read(value);
        if (read.code) style = styles.index({ code: read.code }, style);
      } else content = this.quantity(value) ?? asWritten(value);
    } else {
      content = isEmpty(value) ? null : asWritten(value);
    }
    if (typeof content === "number" && !(typeof value === "string" && value.includes("%")))
      content = asPart(content, code, told);
    // 30:00 is more than a day, not 6 in the morning.
    const suited = typeof content === "number" ? lastingOver(code, content) : code;
    if (suited !== code) style = styles.index({ code: suited }, style);
    cells.write(row, column, content, style);
  }

  /** The header of a table is also the name of its column, in the table and in the formulas: a text, as it is returned; null for any other cell. */
  private renameHeader(entry: SheetEntry, row: number, column: number, value: unknown): string | null {
    const table = this.blocks.find(
      ({ part, sheet, area, isBare }) =>
        part && !isBare && sheet === entry.name && area.top === row && isInside(area, row, column),
    );
    if (!table?.part) return null;
    const old = table.columns[column - table.area.left] ?? "";
    const name = plainText(value).replace(/\s+/gu, " ").trim();
    if (old === name) return name;
    if (!name || isFormula(value) || table.columns.some((c) => c !== old && isSameName(c, name)))
      throw new OfficeError(
        `${cellName(row, column)}: the columns of table ${table.name} need distinct names, written as texts`,
        { code: "invalid_op", fix: "give another name" },
      );
    const list = childElements(childElements(this.file.edit(table.part), "tableColumns")[0]);
    const element = list[column - table.area.left];
    if (element) element.attributes["name"] = name;
    const [before, after] = [columnReference("", old), columnReference("", name)];
    mapFormulas(
      this.book,
      (reference) => reference,
      (text, home) =>
        text.startsWith(`${table.name}[`) || (home === table.sheet && text.startsWith("["))
          ? text.replaceAll(before, () => after)
          : text,
    );
    this.forget();
    return name;
  }

  /** Applies a change to every text of some sheets: their cells, what quotes them, their printed pages, their charts. */
  rewrite(change: Change, entries: readonly SheetEntry[] = this.book.sheets): number {
    const { file } = this;
    let count = 0;
    const changed = (text: string): string => {
      const piece = { text };
      count += change([piece]);
      return piece.text;
    };
    for (const entry of entries) {
      const cells = this.book.cells(entry);
      const before = count;
      for (const { row, column, cell } of [...cells.all()]) {
        const value = cells.value(row, column);
        const rich = cell.type === "s" ? this.book.texts.rewrite(Number(cell.text), change) : null;
        if (rich) {
          count += rich.count;
          if (rich.count > 0 && this.renameHeader(entry, row, column, rich.text) === null) {
            cell.text = String(rich.place);
            this.open(entry).touch(row);
          } else if (rich.count > 0) this.open(entry).write(row, column, rich.text);
          continue;
        }
        const text = cell.formula || typeof value !== "string" ? value : changed(value);
        if (text === value || typeof text !== "string") continue;
        const header = this.renameHeader(entry, row, column, text);
        this.open(entry).write(row, column, header ?? text);
      }
      if (count > before) requote(cells.root, change);
      for (const printed of descendants(cells.root, PRINTED)) {
        const text = changed(textOf(printed));
        if (text !== textOf(printed)) this.open(entry).changed = true;
        printed.children = [text];
      }
      const { drawing, charts } = this.book.drawn(entry);
      for (const part of drawing ? [drawing, ...charts] : []) {
        const found = rewriteDrawn(file.xml(part), change);
        if (found > 0) file.edit(part);
        count += found;
      }
    }
    return count;
  }
}

/** The rules and lists of a sheet quote the texts of its cells: they follow. */
function requote(sheet: XmlElement, change: Change): void {
  for (const rule of descendants(sheet, ["formula", "formula1"]))
    rule.children = [
      textOf(rule).replace(/"((?:[^"]|"")*)"/gu, (_, quoted: string) => {
        const piece = { text: quoted.replaceAll('""', '"') };
        change([piece]);
        return `"${piece.text.replaceAll('"', '""')}"`;
      }),
    ];
}

/** An operation on this format, held to the fields it names. */
export const operation = operationOn<Editor>();
