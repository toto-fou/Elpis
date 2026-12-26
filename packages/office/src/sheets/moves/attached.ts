// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/moves/attached.ts — what is attached to the cells of a sheet, outside the sheet itself, goes with them: drawings, links, comments, pivot tables. */
import { child, descendants, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Area } from "../formulas/address";
import type { SheetEntry, Workbook } from "../workbook";
import { mapAreas, mapSheetAreas } from "./areas";
import type { Shift } from "./shift";

/** What places a drawing on cells, even inside a choice between two programs. */
export const ANCHORS = ["xdr:oneCellAnchor", "xdr:twoCellAnchor"];

/** Moves what is anchored to cells outside the sheet itself: drawings, comments, their old shapes, pivot tables. */
export function shiftAnchors(book: Workbook, entry: SheetEntry, shift: Shift): void {
  const { file } = book;
  const isRow = shift.axis === "row";
  const move = (element: XmlElement): void => {
    element.children = [String(shift.anchor(Number(textOf(element)) + 1) - 1)];
  };
  for (const link of file.relations(entry.part)) {
    if (link.external || !file.has(link.target)) continue;
    if (link.kind === "drawing")
      for (const anchor of descendants(file.edit(link.target), ANCHORS)) {
        if (anchor.attributes["editAs"] === "absolute") continue;
        for (const corner of ["xdr:from", "xdr:to"]) {
          const index = child(child(anchor, corner), isRow ? "xdr:row" : "xdr:col");
          if (index) move(index);
        }
      }
    else if (["comments", "threadedComment", "pivotTable"].includes(link.kind))
      mapSheetAreas(file.edit(link.target), (area) => shift.area(area));
    else if (link.kind === "vmlDrawing")
      for (const element of descendants(file.edit(link.target)))
        if (element.name.endsWith(isRow ? ":Row" : ":Column")) move(element);
  }
}

/** Puts what is attached to the cells of some rows in the rows these went to: links, comments. */
export function followRows(
  book: Workbook,
  entry: SheetEntry,
  { left, right }: Area,
  moves: ReadonlyMap<number, number>,
): void {
  const { file } = book;
  const cells = book.cells(entry);
  const moved = (area: Area): Area => {
    const to = area.top === area.bottom && area.left >= left && area.right <= right && moves.get(area.top);
    return to ? { ...area, top: to, bottom: to } : area;
  };
  for (const { attributes } of descendants(cells.root, "hyperlink"))
    attributes["ref"] = mapAreas(attributes["ref"] ?? "", moved);
  for (const { external, kind, target } of file.relations(entry.part)) {
    if (external || !file.has(target)) continue;
    if (kind === "comments" || kind === "threadedComment") mapSheetAreas(file.edit(target), moved);
    if (kind !== "vmlDrawing") continue;
    for (const note of descendants(file.edit(target))) {
      // Each program has its own prefix.
      const [prefix = ""] = /^\w+(?=:ClientData$)/u.exec(note.name) ?? [];
      if (!prefix) continue;
      const [row, column] = [child(note, `${prefix}:Row`), child(note, `${prefix}:Column`)];
      const at = Number(textOf(column ?? "")) + 1;
      const to = at >= left && at <= right ? moves.get(Number(textOf(row ?? "")) + 1) : undefined;
      if (row && to) row.children = [String(to - 1)];
    }
  }
}
