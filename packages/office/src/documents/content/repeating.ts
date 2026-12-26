// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/repeating.ts — the parts of a template written once for each item of a list, or when a value says so: the row that says {{items.name}}, the blocks between {{#items}} and {{/items}}. */
import { fold, isFields, isOff } from "../../input/fields";
import type { Fields } from "../../input/fields";
import { childElements, descendants, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { fieldsIn, filler } from "../../text/replace";
import type { WordFile } from "../document";
import { rewriteTexts } from "./replacing";
import { replicaOf } from "./rewriting";

/** Whether a value is a list of items, each with its own fields. */
export const isRepeated = (value: unknown): value is Fields[] =>
  Array.isArray(value) && value.every(isFields);

/** Values inside others under one name: {client: {name}} gives "client.name". */
export const flattened = (values: Fields, lead = ""): Fields =>
  Object.fromEntries(
    Object.entries(values).flatMap(([name, value]) =>
      isFields(value) ? Object.entries(flattened(value, `${lead}${name}.`)) : [[lead + name, value]],
    ),
  );

/** Whether a paragraph only says where a repeated part starts, "{{#items}}", or ends, "{{/items}}". */
export function isMark(element: XmlElement | undefined, sign: "#" | "/", name: string): boolean {
  if (element?.name !== "w:p") return false;
  const [, found, about = ""] = /^\s*\{\{\s*([#/])\s*([^{}]+?)\s*\}\}\s*$/u.exec(textOf(element)) ?? [];
  return found === sign && fold(about) === fold(name);
}

/** Whether a row is written once for each item: it says a field of theirs. */
export const isRowOf = (row: XmlElement, name: string): boolean =>
  fieldsIn(textOf(row)).some((field) => field.includes(".") && fold(field.split(".")[0]) === fold(name));

/** What elements ask for, folded: the names of their fields and of their marks, and those of the lists they read. */
export const askedIn = (elements: readonly XmlElement[]): Set<string> =>
  new Set(
    elements
      .flatMap((element) => fieldsIn(textOf(element)))
      .flatMap((field) => [fold(field), fold(field.split(".")[0])]),
  );

/** What is given around a part, and the names nothing is left to fill of: decided of, or gone with what asked for them. */
export interface Around {
  values: Fields;
  settled: Set<string>;
}

/** Writes otherwise what stands between the marks of a name, wherever an element holds them; says whether it does. */
function rewriteParts(
  root: XmlElement,
  name: string,
  write: (inside: XmlElement[]) => readonly XmlElement[],
): boolean {
  let isFound = false;
  for (const holder of [root, ...descendants(root, ["w:tc", "w:txbxContent", "w:sdtContent"])]) {
    const markFrom = (from: number, sign: "#" | "/"): number =>
      holder.children.findIndex((e, i) => i >= from && typeof e !== "string" && isMark(e, sign, name));
    for (let start = markFrom(0, "#"); start >= 0; start = markFrom(0, "#")) {
      const end = markFrom(start, "/");
      if (end < 0) break;
      const inside = holder.children.slice(start + 1, end).filter((node) => typeof node !== "string");
      holder.children.splice(start, end - start + 1, ...write(inside));
      isFound = true;
    }
    const isEnded = childElements(holder).at(-1)?.name === "w:p";
    if (isFound && !isEnded && /^w:(?:tc|txbxContent|hdr|ftr)$/u.test(holder.name))
      holder.children.push(x("w:p"));
  }
  return isFound;
}

/** Keeps what stands between the marks of a value, or takes it away when it says no; says whether there was any. */
export function decide(root: XmlElement, name: string, value: unknown, settled: Set<string>): boolean {
  const isFound = rewriteParts(root, name, (inside) => {
    if (!isOff(value)) return inside;
    for (const asked of askedIn(inside)) settled.add(asked);
    return [];
  });
  if (isFound) settled.add(fold(name));
  return isFound;
}

/** Copies of elements, one for each item, their fields filled: "{{items.name}}" and "{{name}}" are the same there. */
export function copies(
  document: WordFile,
  models: readonly XmlElement[],
  name: string,
  items: readonly Fields[],
  around: Around,
): XmlElement[] {
  const ids = { next: () => document.next("wp:docPr") };
  const asked = askedIn(models);
  // A part that is repeated for a list does not repeat its rows for that list again.
  const beyond = Object.fromEntries(Object.entries(around.values).filter(([one]) => one !== name));
  return items.flatMap((item, i) => {
    const holder = x(
      "copies",
      null,
      models.map((model) => replicaOf(model, ids)),
    );
    const own = flattened(item);
    const given = { ...own, ...flattened(own, `${name}.`) };
    const all = { ...beyond, ...given };
    for (const [inside, value] of Object.entries(all).filter(([one]) => asked.has(fold(one))))
      if (isRepeated(value)) {
        const write = (parts: readonly XmlElement[]): XmlElement[] => {
          around.settled.add(fold(inside));
          return copies(document, parts, inside, value, { ...around, values: all });
        };
        rewriteParts(holder, inside, write);
        for (const table of descendants(holder, "w:tbl"))
          table.children = childElements(table).flatMap((row) =>
            row.name === "w:tr" && isRowOf(row, inside) ? write([row]) : [row],
          );
      } else decide(holder, inside, value, around.settled);
    const single = Object.entries(given).filter(([, value]) => !isRepeated(value));
    const values = { ...Object.fromEntries(single), [`${name}.#`]: i + 1 };
    rewriteTexts(holder, filler(values, new Set()), () => false);
    return childElements(holder);
  });
}
