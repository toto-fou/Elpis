// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/ranges.ts — what goes from one place of a document to another: a bookmark, the words a comment is about. */
import { childElements, descendants, removeChildren } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { WordFile } from "../document";

/** Removes the ends of what no longer has a start, and the starts without an end: a bookmark, the words a comment is about. */
export function closeRanges({ file, main }: WordFile): void {
  const root = file.xml(main);
  const idsOf = (name: string): Set<string> =>
    new Set([...descendants(root, name)].map((e) => e.attributes["w:id"] ?? ""));
  const comments = idsOf("w:commentReference");
  for (const { kind, target } of file.relations(main))
    if (kind === "footnotes" || kind === "endnotes")
      for (const { attributes } of descendants(file.xml(target), "w:commentReference"))
        comments.add(attributes["w:id"] ?? "");
  const pairs = [
    ["w:bookmarkStart", "w:bookmarkEnd"],
    ["w:commentRangeStart", "w:commentRangeEnd"],
  ].map(([start = "", end = ""]) => {
    const [opened, closed] = [idsOf(start), idsOf(end)];
    const isWhole = (id: string): boolean =>
      opened.has(id) && closed.has(id) && (start === "w:bookmarkStart" || comments.has(id));
    return { names: [start, end], isWhole };
  });
  const isLeft = ({ name, attributes }: XmlElement): boolean =>
    pairs.some(({ names, isWhole }) => names.includes(name) && !isWhole(attributes["w:id"] ?? ""));
  const visit = (parent: XmlElement): void => {
    if (childElements(parent).some(isLeft)) removeChildren(parent, isLeft);
    for (const element of childElements(parent)) visit(element);
  };
  visit(root);
  const part = file.first(main, "comments");
  const isGone = (e: XmlElement): boolean => !comments.has(e.attributes["w:id"] ?? "");
  if (part && childElements(file.xml(part), "w:comment").some(isGone))
    removeChildren(file.edit(part), isGone);
}
