// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/moves/grow.ts — data made larger: rows added inside it or under it, a column beside another; what covered it all still does. */
import { child, childElements, descendants, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Region } from "../cells/region";
import { isSameName, readArea } from "../formulas/address";
import type { Area } from "../formulas/address";
import type { Formula } from "../formulas/formula";
import { dataRows } from "../formulas/table";
import type { SheetEntry, Workbook } from "../workbook";
import { mapSheetAreas } from "./areas";
import { ANCHORS } from "./attached";
import { mapFormulas, moveRules } from "./map-formulas";
import { Shift } from "./shift";
import { shiftSheet } from "./shift-sheet";
import { resizeTable } from "./tables";

/** Whether nothing is written nor drawn in an area of a sheet. */
function isClear(book: Workbook, entry: SheetEntry, { top, left, bottom, right }: Area): boolean {
  const cells = book.cells(entry);
  if (!cells.rowNumbers(top, bottom).every((row) => cells.isBlank(row, left, right))) return false;
  const { drawing } = book.drawn(entry);
  const drawn = drawing ? [...descendants(book.file.xml(drawing), ANCHORS)] : [];
  return drawn.every((anchor) => {
    const [from, to] = [child(anchor, "xdr:from"), child(anchor, "xdr:to")];
    const at = (corner: XmlElement | undefined, name: string): number =>
      Number(textOf(child(corner, name) ?? "")) + 1;
    const row = at(from, "xdr:row");
    const isBeside = at(from, "xdr:col") > right || (to !== undefined && at(to, "xdr:col") < left);
    return from === undefined || isBeside || row < top || row > bottom;
  });
}

/** Adds rows to the data of a region, before the row `at` or under the last one; what covered all the rows covers the new ones too: table, rules, lists, charts, sums. True when all the sheet went down. */
export function growRegion(
  book: Workbook,
  entry: SheetEntry,
  region: Region,
  at: number,
  count: number,
): boolean {
  const { area } = region;
  const { first, last } = dataRows(region);
  const isUnder = at > last;
  const room = { ...area, top: last + 1, bottom: last + count + 1 };
  const isShifted = !isUnder || region.totals || !isClear(book, entry, room);
  if (isShifted) shiftSheet(book, entry, Shift.add(entry.name, "row", at, count));
  if (!isUnder && at > first) return isShifted;
  const [top, bottom] = isUnder ? [first, last] : [first + count, last + count];
  const covers = (from: number, to: number): boolean => to === bottom && (from === top || from === area.top);
  const grown = (from: number, to: number): [number, number] =>
    isUnder ? [from, to + count] : [Math.min(from, first), to];
  mapFormulas(book, (reference, home, place) => {
    const { from, to } = reference;
    if (from.row === null || to?.row == null) return reference;
    if (!isSameName(reference.sheet ?? home, entry.name)) return reference;
    // A running total starts at the first row and stops at its own.
    const isInside = home === entry.name && place !== null && place.row >= top && place.row <= bottom;
    const isRunning = isInside && !to.fixedRow && place.column >= area.left && place.column <= area.right;
    const isGrown = isUnder
      ? covers(from.row, to.row) && !isRunning
      : covers(from.row, to.row) || (from.fixedRow && from.row === top);
    if (!isGrown) return reference;
    const [start, end] = grown(from.row, to.row);
    return { ...reference, from: { ...from, row: start }, to: { ...to, row: end } };
  });
  if (!isUnder)
    moveRules(book.cells(entry).root, (a) => ({
      rows: covers(a.top, a.bottom) ? Math.min(0, first - a.top) : 0,
      columns: 0,
    }));
  mapSheetAreas(book.cells(entry).root, (a) => {
    if (!covers(a.top, a.bottom)) return a;
    const [start, end] = grown(a.top, a.bottom);
    return { ...a, top: start, bottom: end };
  });
  if (region.part === null || !isUnder) return isShifted;
  const table = book.file.edit(region.part);
  const now = readArea(table.attributes["ref"] ?? "") ?? area;
  resizeTable(table, { ...now, bottom: area.bottom + count });
  return isShifted;
}

/** Adds an empty column to a region, and to its table; `formula` is the one all its rows share. */
export function widenRegion(
  book: Workbook,
  entry: SheetEntry,
  { area, part }: Region,
  column: number,
  { name, formula, isSummed }: { name: string; formula: Formula | null; isSummed: boolean },
): void {
  shiftSheet(book, entry, Shift.add(entry.name, "column", column, 1));
  const list = part ? child(book.file.edit(part), "tableColumns") : undefined;
  if (part === null || list === undefined) return;
  const at = column - area.left;
  // The shift has already put one there when it is inside the table.
  const others = childElements(list).filter(
    (_, i) => i !== at || column > area.right || column === area.left,
  );
  const id = Math.max(0, ...others.map((c) => Number(c.attributes["id"]))) + 1;
  const own = x(
    "tableColumn",
    { id, name, totalsRowFunction: isSummed ? "sum" : null },
    formula?.isSteady ? x("calculatedColumnFormula", null, formula.text.slice(1)) : null,
  );
  list.children = others.toSpliced(at, 0, own);
  list.attributes["count"] = String(list.children.length);
  resizeTable(book.file.edit(part), { ...area, right: area.right + 1 });
}
