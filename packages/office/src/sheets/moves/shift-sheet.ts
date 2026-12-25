// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/moves/shift-sheet.ts — inserts and removes rows or columns: formulas, names, tables, rules, charts, comments and merged cells all follow. */
import { child, path } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { regionOf } from "../cells/region";
import { cellName, isSameName } from "../formulas/address";
import type { Reference } from "../formulas/address";
import type { Formula } from "../formulas/formula";
import { columnReference, dataRows } from "../formulas/table";
import type { SheetEntry, Workbook } from "../workbook";
import { mapAreas, mapSheetAreas, removeListed } from "./areas";
import { shiftAnchors } from "./attached";
import { mapFormulas, moveRules } from "./map-formulas";
import type { At } from "./map-formulas";
import type { Shift } from "./shift";
import { shiftFilter, shiftTables } from "./tables";

type Corner = Reference["from"];

/** Widths of the columns after some are inserted or removed. */
function shiftWidths(root: XmlElement, shift: Shift): void {
  if (shift.axis !== "column") return;
  removeListed(root, "cols", ({ attributes }) => {
    const span = shift.span(Number(attributes["min"]), Number(attributes["max"]));
    if (span) [attributes["min"], attributes["max"]] = [String(span[0]), String(span[1])];
    return span === null;
  });
}

/** The ends of printed pages, each after the row or the column it names. */
function shiftBreaks(root: XmlElement, shift: Shift): void {
  const taken = new Set([0]);
  removeListed(root, shift.axis === "row" ? "rowBreaks" : "colBreaks", ({ attributes }) => {
    const id = shift.anchor(Number(attributes["id"]) + 1) - 1;
    attributes["id"] = String(id);
    return taken.size === taken.add(id).size;
  });
}

/** Formulas that read the rows next to theirs, where some of these are added or removed: they go on reading their neighbours, as if copied again. */
function realigned(
  book: Workbook,
  entry: SheetEntry,
  shift: Shift,
): { row: number; column: number; formula: Formula }[] {
  const found: { row: number; column: number; formula: Formula }[] = [];
  if (shift.axis !== "row") return found;
  const cells = book.cells(entry);
  const tables = book.tablesOn(entry.part);
  for (const block of tables.length > 0 ? tables : [regionOf(book, entry) ?? []].flat()) {
    const { area } = block;
    const { first, last } = dataRows(block);
    const isRegular = (formula: Formula, row: number, column: number): boolean =>
      [-1, 1].some((by) => {
        const next = row + by < first || row + by > last ? undefined : cells.cell(row + by, column)?.formula;
        return next?.is(formula.copy(by, 0)) ?? false;
      });
    const isNear = ({ sheet, from, to }: Reference): boolean =>
      isSameName(sheet ?? entry.name, entry.name) &&
      [from, to ?? from].some(
        (c) => c.row !== null && !c.fixedRow && c.row >= area.top && c.row <= area.bottom,
      );
    for (const { before, after } of shift.edges)
      for (const [start, step] of [
        [after, 1],
        [before, -1],
      ] as const)
        for (let column = area.left; column <= area.right; column++)
          for (let row = start; row >= first && row <= last; row += step) {
            const formula = cells.cell(row, column)?.formula;
            const to = shift.index(row);
            if (!formula || formula.isSteady || to === null || !isRegular(formula, row, column)) break;
            const follow = (corner: Corner): Corner => {
              if (corner.row === null) return corner;
              return { ...corner, row: corner.fixedRow ? shift.anchor(corner.row) : corner.row + to - row };
            };
            const usual = formula.map((r) => shift.reference(r, entry.name));
            const wanted = formula.map((r) =>
              isNear(r)
                ? { ...r, from: follow(r.from), to: r.to && follow(r.to) }
                : shift.reference(r, entry.name),
            );
            if (usual.is(wanted)) break;
            found.push({ row: to, column, formula: wanted });
          }
  }
  return found;
}

/** Inserts or removes rows or columns of a sheet; returns where formulas have lost what they read, and hold #REF!. */
export function shiftSheet(book: Workbook, entry: SheetEntry, shift: Shift): string[] {
  const cells = book.cells(entry);
  const followed = realigned(book, entry, shift);
  const [broken, others] = [new Set<string>(), new Set<string>()];
  const lose = (home: string, at: At): null => {
    if (at === null) others.add(home);
    else {
      const to = isSameName(home, entry.name) ? shift.index(at[shift.axis]) : at[shift.axis];
      const place = { ...at, [shift.axis]: to ?? 0 };
      if (to !== null) broken.add(`${home}!${cellName(place.row, place.column)}`);
    }
    return null;
  };
  const lost = book.tablesOn(entry.part).map(({ name, area, columns }) => ({
    name,
    isWhole: shift.area(area) === null,
    columns: columns.filter((_, i) => shift.axis === "column" && shift.index(area.left + i) === null),
  }));
  const isLost = (text: string, home: string): boolean =>
    lost.some(
      ({ name, isWhole, columns }) =>
        (text.toLowerCase().startsWith(`${name.toLowerCase()}[`) ||
          (home === entry.name && text.startsWith("["))) &&
        (isWhole ||
          columns.some((column) => text.toLowerCase().includes(columnReference("", column).toLowerCase()))),
    );
  // A rule is said for the first cell of its block that stays.
  const lostBefore = (first: number, last: number): number => {
    let at = first;
    while (at <= last && shift.index(at) === null) at += 1;
    return at > last ? 0 : at - first;
  };
  moveRules(cells.root, ({ top, bottom, left, right }) =>
    shift.axis === "row"
      ? { rows: lostBefore(top, bottom), columns: 0 }
      : { rows: 0, columns: lostBefore(left, right) },
  );
  mapFormulas(
    book,
    (reference, home, at) => shift.reference(reference, home) ?? lose(home, at),
    (text, home, at) => (isLost(text, home) ? (lose(home, at) ?? "#REF!") : text),
  );
  const titles = shiftTables(book, entry, shift);
  // A formula over several cells names them.
  const moved = new Map<Formula, Formula>();
  for (const { row, cell, formula } of cells.formulas()) {
    const area = formula.array?.area;
    if (area && formula.array) {
      const to = shift.area(area);
      const after = moved.get(formula) ?? (to ? formula.over({ ...formula.array, area: to }) : formula);
      moved.set(formula, after);
      cells.rewrite(row, cell, after);
    }
    const own = child(cell.whole ?? undefined, "f")?.attributes;
    if (!own?.["ref"]) continue;
    own["ref"] = mapAreas(own["ref"], (area) => shift.area(area)) || cellName(row, 1);
    cells.touch(row);
  }
  cells.move(shift);
  for (const { row, column, title } of titles)
    cells.write(row, column, title, cells.styleOf(row, column - 1));
  for (const { row, column, formula } of followed) {
    const cell = cells.cell(row, column);
    if (cell) cells.rewrite(row, cell, formula);
    if (!formula.text.includes("#REF!")) broken.delete(`${entry.name}!${cellName(row, column)}`);
  }
  shiftFilter(cells.root, shift);
  mapSheetAreas(cells.root, (area) => shift.area(area));
  // One cell is no merge.
  removeListed(cells.root, "mergeCells", ({ attributes }) => !attributes["ref"]?.includes(":"));
  shiftBreaks(cells.root, shift);
  shiftWidths(cells.root, shift);
  shiftAnchors(book, entry, shift);
  const pane = path(cells.root, "sheetViews", "sheetView", "pane");
  const split = shift.axis === "row" ? "ySplit" : "xSplit";
  const frozen = pane?.attributes["state"]?.startsWith("frozen") ? Number(pane.attributes[split] ?? 0) : 0;
  // A row inserted above the frozen line pushes it down.
  if (pane && frozen > 0) pane.attributes[split] = String(Math.max(1, shift.span(1, frozen)?.[1] ?? 1));
  const isToldBy = (home: string): boolean => [...broken].some((place) => place.startsWith(`${home}!`));
  const unnamed = [...others].filter((home) => !isToldBy(home));
  return [
    ...broken,
    ...unnamed.map((home) => (home ? `a chart or a rule of ${home}` : "a name or a pivot table")),
  ];
}
