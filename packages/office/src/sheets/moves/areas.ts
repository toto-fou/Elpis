// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/moves/areas.ts — the blocks and the lists a part names in its attributes: changed all at once, and removed once they are empty. */
import { child, childElements, removeChildren, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { areaText, readArea } from "../formulas/address";
import type { Area } from "../formulas/address";

/** Removes elements of a list, and the list itself once it is empty. */
export function removeListed(parent: XmlElement, name: string, test: (element: XmlElement) => boolean): void {
  const list = child(parent, name);
  if (list === undefined) return;
  removeChildren(list, test);
  if (list.attributes["count"] !== undefined) list.attributes["count"] = String(list.children.length);
  if (list.attributes["manualBreakCount"] !== undefined)
    list.attributes["manualBreakCount"] = String(
      childElements(list).filter(({ attributes }) => attributes["man"] === "1").length,
    );
  if (list.children.length === 0) removeChildren(parent, (e) => e === list);
}

/** "A1:B2 D4" after a change of each of its blocks; "" when none is left. */
export const mapAreas = (text: string, change: (area: Area) => Area | null): string =>
  text
    .split(/\s+/u)
    .flatMap((part) => {
      const area = readArea(part);
      if (area === null) return [part];
      const changed = change(area);
      return changed === null ? [] : [areaText(changed)];
    })
    .join(" ");

/** Whether an element of a more recent Excel has lost the cells it was for. */
function isSpent(element: XmlElement): boolean {
  const { name, children } = element;
  if (/(?:^|:)(?:conditionalFormattings|sparklines|sparklineGroups|ext|extLst)$/u.test(name))
    return children.length === 0;
  const inside = childElements(element);
  if (name.endsWith(":sparklineGroup")) return !inside.some((e) => e.name.endsWith(":sparklines"));
  return inside.some((e) => e.name.endsWith(":sqref") && textOf(e) === "");
}

/** Changes the blocks a sheet names: merged cells, rules, lists, links, filters. Those left empty are removed. */
export function mapSheetAreas(root: XmlElement, change: (area: Area) => Area | null): void {
  const clean = (parent: XmlElement): void => {
    const before = childElements(parent).length;
    removeChildren(parent, (element) => {
      for (const key of ["ref", "sqref", "topLeftCell", "activeCell"]) {
        const text = element.attributes[key];
        if (text === undefined || element.name === "dimension") continue;
        element.attributes[key] = mapAreas(text, change);
        if (element.attributes[key] !== "") continue;
        if (key === "ref" || key === "sqref") return true;
        element.attributes[key] = "A1";
      }
      if (/(?:^|:)sqref$/u.test(element.name)) element.children = [mapAreas(textOf(element), change)];
      const isHeld = element.children.length > 0;
      clean(element);
      return element.attributes["count"] === "0" || (isHeld && isSpent(element));
    });
    const after = childElements(parent).length;
    if (before !== after && parent.attributes["count"] !== undefined)
      parent.attributes["count"] = String(after);
  };
  clean(root);
  removeChildren(
    root,
    (e) => ["mergeCells", "hyperlinks", "dataValidations"].includes(e.name) && e.children.length === 0,
  );
}
