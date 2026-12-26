// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/moves/map-formulas.ts — every formula of a workbook passed through a change, wherever it is written. */
import { child, childElements, descendants, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { formulaIn } from "../cells/row-text";
import { readArea, readReference, referenceText } from "../formulas/address";
import type { Area, Reference } from "../formulas/address";
import { Formula } from "../formulas/formula";
import type { Workbook } from "../workbook";

const isFormulaElement = ({ name }: XmlElement): boolean =>
  /(?:^|:)(?:f|formula[12]?|\w+Formula)$/u.test(name);

/** Writes the formulas of the rules and lists of a sheet from another cell of their block: they are said for its first one. */
export function moveRules(root: XmlElement, stepOf: (area: Area) => { rows: number; columns: number }): void {
  for (const rule of descendants(root)) {
    if (!/(?:^|:)(?:conditionalFormatting|dataValidation)$/u.test(rule.name)) continue;
    const place = rule.attributes["sqref"] ?? textOf(child(rule, "xm:sqref") ?? "");
    const area = readArea(place.split(/\s/u)[0] ?? "");
    const { rows, columns } = area ? stepOf(area) : { rows: 0, columns: 0 };
    if (rows === 0 && columns === 0) continue;
    for (const element of descendants(rule))
      if (isFormulaElement(element) && textOf(element))
        element.children = [new Formula(`=${textOf(element)}`).copy(rows, columns).text.slice(1)];
  }
}

export type At = { row: number; column: number } | null;
/** Passes every reference of the workbook through `change`, and the names of columns through `rename`, with the sheet they are written in ("" for a name of the whole workbook) and their cell when they are in one: cells, rules, lists, names, tables, charts, sources of pivot tables. */
export function mapFormulas(
  book: Workbook,
  change: (reference: Reference, home: string, at: At) => Reference | null,
  rename?: (column: string, home: string, at: At) => string,
): void {
  const { file } = book;
  const mapped = (formula: Formula, home: string, at: At): Formula =>
    formula.map((r) => change(r, home, at), rename && ((column) => rename(column, home, at)));
  const mappedText = (text: string, home: string, at: At = null): string =>
    mapped(new Formula(formulaIn(text)), home, at).text.slice(1);
  /** Changes the text of an element; true when it is another one. */
  const update = (element: XmlElement, home: string, at: At = null): boolean => {
    const before = textOf(element);
    const after = before && mappedText(before, home, at);
    if (after === before) return false;
    element.children = [after];
    return true;
  };
  const updatePart = (part: string, home: string): void => {
    const changed = [...descendants(file.xml(part))].filter(isFormulaElement).map((e) => update(e, home));
    if (changed.includes(true)) file.edit(part);
  };
  for (const entry of book.sheets) {
    const cells = book.cells(entry);
    /** Formulas that read the same in every row are worked out once. */
    const steady = new Map<Formula, Formula>();
    for (const found of cells.formulas()) {
      const { row, cell, formula } = found;
      const after = steady.get(formula) ?? mapped(formula, entry.name, found);
      if (formula.isSteady || formula.array?.area) steady.set(formula, after);
      cells.rewrite(row, cell, after);
    }
    for (const element of descendants(cells.root)) {
      if (isFormulaElement(element)) cells.changed = update(element, entry.name) || cells.changed;
      const { type, val } = element.attributes;
      if (element.name === "cfvo" && type === "formula" && val) {
        element.attributes["val"] = mappedText(val, entry.name);
        cells.changed = true;
      }
    }
  }
  for (const { part, home } of book.charts) updatePart(part, home);
  for (const entry of book.sheets) {
    const { drawing } = book.drawn(entry);
    // A shape may show the text of a cell.
    for (const { attributes } of drawing ? descendants(file.xml(drawing), "xdr:sp") : []) {
      const { textlink: before = "" } = attributes;
      const after = before && mappedText(before, entry.name);
      if (after === before) continue;
      attributes["textlink"] = after;
      if (drawing) file.edit(drawing);
    }
  }
  for (const { part, sheet, area } of book.tables)
    for (const [i, column] of [...descendants(file.xml(part), "tableColumn")].entries())
      // The formula of a column stands for that of its first row.
      for (const element of childElements(column))
        if (update(element, sheet, { row: area.top + 1, column: area.left + i })) file.edit(part);
  for (const name of book.names) update(name, book.scopeOf(name));
  for (const part of book.pivotSources)
    for (const { attributes } of descendants(file.xml(part), "worksheetSource")) {
      const { ref = "", sheet = "" } = attributes;
      const read = readReference(ref);
      const before = read && { ...read, sheet };
      const after = before && change(before, "", null);
      if (!after || after === before) continue;
      attributes["ref"] = referenceText({ ...after, sheet: null });
      attributes["sheet"] = after.sheet ?? sheet;
      file.edit(part);
    }
}
