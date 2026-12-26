// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/cells/array-mark.ts — how a workbook marks the formulas whose result fills as many cells as it needs: without it, Excel shows one value. */
import { child, childElements, ensure, put, SHEET_NAMESPACE, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { METADATA_ORDER } from "../order";

const NAME = "XLDAPR";
const DYNAMIC = "http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray";
const DYNAMIC_ID = "{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}";
const KEPT =
  "copy pasteAll pasteValues merge splitFirst rowColShift clearFormats clearComments assign coerce cellMeta";
const DYNAMIC_TYPE = {
  name: NAME,
  minSupportedVersion: 120_000,
  ...Object.fromEntries(KEPT.split(" ").map((key) => [key, 1])),
};

export const blankMetadata = (): XmlElement =>
  x("metadata", { xmlns: SHEET_NAMESPACE, "xmlns:xda": DYNAMIC });

/** Place from 1 of an element of a counted list, added when no one passes the test. */
function placeIn(list: XmlElement, test: (element: XmlElement) => boolean, create: () => XmlElement): number {
  const at = childElements(list).findIndex(test) + 1 || list.children.push(create());
  list.attributes["count"] = String(list.children.length);
  return at;
}

/** The number cells give to be marked, in the metadata of the workbook: added when it has none. */
export function arrayMark(root: XmlElement): string {
  const isNamed = ({ attributes }: XmlElement): boolean => attributes["name"] === NAME;
  const types = ensure(root, "metadataTypes", METADATA_ORDER);
  const type = placeIn(types, isNamed, () => x("metadataType", DYNAMIC_TYPE));
  if (!childElements(root, "futureMetadata").some(isNamed)) {
    const properties = x("xda:dynamicArrayProperties", { fDynamic: 1, fCollapsed: 0 });
    const extension = x("ext", { uri: DYNAMIC_ID, "xmlns:xda": DYNAMIC }, properties);
    const block = x("bk", null, x("extLst", null, extension));
    put(root, x("futureMetadata", { name: NAME, count: 1 }, block), METADATA_ORDER);
  }
  const isMark = (element: XmlElement): boolean => {
    const { t, v } = child(element, "rc")?.attributes ?? {};
    return t === String(type) && v === "0";
  };
  const cells = ensure(root, "cellMetadata", METADATA_ORDER);
  return String(placeIn(cells, isMark, () => x("bk", null, x("rc", { t: type, v: 0 }))));
}
