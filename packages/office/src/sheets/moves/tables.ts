// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/moves/tables.ts — the tables of a sheet when it changes: their block, their columns, their filter and their total. */
import { OfficeError } from "../../input/error";
import { child, childElements, removeChildren, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { areaText, readArea } from "../formulas/address";
import type { Area } from "../formulas/address";
import type { SheetEntry, Workbook } from "../workbook";
import { mapSheetAreas, removeListed } from "./areas";
import type { Shift } from "./shift";

/** Columns of a table after some of the sheet are inserted or removed inside it; returns the names of the new ones. */
function shiftColumns(root: XmlElement, area: Area, shift: Shift): string[] {
  const list = child(root, "tableColumns");
  if (list === undefined) return [];
  const columns = childElements(list);
  const names: string[] = [];
  if (shift.added === null) list.children = columns.filter((_, i) => shift.index(area.left + i) !== null);
  else {
    const { at, count } = shift.added;
    if (at <= area.left || at > area.right) return [];
    const taken = new Set(columns.map((c) => c.attributes["name"]?.toLowerCase()));
    for (let n = 1; names.length < count; n++) if (!taken.has(`column${n}`)) names.push(`Column${n}`);
    const id = Math.max(...columns.map((c) => Number(c.attributes["id"]))) + 1;
    const added = names.map((name, i) => x("tableColumn", { id: id + i, name }));
    list.children = columns.toSpliced(at - area.left, 0, ...added);
  }
  list.attributes["count"] = String(list.children.length);
  return names;
}

/** The columns a filter hides rows by, counted from its first one, after some are inserted or removed. */
export function shiftFilter(parent: XmlElement, shift: Shift): void {
  const filter = child(parent, "autoFilter");
  const area = readArea(filter?.attributes["ref"] ?? "");
  const moved = area && shift.area(area);
  if (!filter || !moved || shift.axis === "row") return;
  removeChildren(filter, ({ name, attributes }) => {
    if (name !== "filterColumn") return false;
    const to = shift.index(area.left + Number(attributes["colId"]));
    attributes["colId"] = String((to ?? 0) - moved.left);
    return to === null;
  });
}

/** Takes away what a table knows of a total row that is no more. */
function forgetTotals(root: XmlElement): void {
  delete root.attributes["totalsRowCount"];
  root.attributes["totalsRowShown"] = "0";
  for (const column of childElements(child(root, "tableColumns"))) {
    for (const key of ["totalsRowLabel", "totalsRowFunction"]) delete column.attributes[key];
    removeChildren(column, (e) => e.name === "totalsRowFormula");
  }
}

/** Moves the tables of a sheet; returns the titles their new columns need once the cells have moved. */
export function shiftTables(
  book: Workbook,
  entry: SheetEntry,
  shift: Shift,
): { row: number; column: number; title: string }[] {
  const titles: { row: number; column: number; title: string }[] = [];
  const { file } = book;
  const cells = book.cells(entry);
  for (const { part, area, name, totals } of book.tablesOn(entry.part)) {
    const moved = shift.area(area);
    const root = file.edit(part);
    if (moved === null || (shift.axis === "row" && shift.index(area.top) === null)) {
      if (moved !== null)
        throw new OfficeError(`row ${area.top} is the header of table ${name}`, {
          code: "invalid_op",
          fix: `keep it, or delete the whole table: row = "${area.top}:${area.bottom}"`,
        });
      const id = book.unlink(entry.part, part);
      removeListed(cells.root, "tableParts", (e) => e.attributes["r:id"] === id);
      file.delete(part);
      continue;
    }
    if (shift.axis === "column")
      for (const [i, title] of shiftColumns(root, area, shift).entries())
        titles.push({ row: area.top, column: (shift.added?.at ?? 0) + i, title });
    if (totals && shift.axis === "row" && shift.index(area.bottom) === null) forgetTotals(root);
    shiftFilter(root, shift);
    mapSheetAreas(root, (area) => shift.area(area));
    resizeTable(root, moved);
  }
  return titles;
}

/** Gives a table another block; its filter covers the same rows without the total. */
export function resizeTable(root: XmlElement, area: Area): void {
  root.attributes["ref"] = areaText(area);
  const filter = child(root, "autoFilter");
  const totals = Number(root.attributes["totalsRowCount"] ?? 0);
  if (filter) filter.attributes["ref"] = areaText({ ...area, bottom: area.bottom - totals });
}
