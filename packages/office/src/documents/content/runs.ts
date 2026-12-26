// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/runs.ts — what a paragraph is made of: its runs whatever holds them, their words, the marks of its notes, its drawings. */
import { childElements, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";

/** What holds no text of the paragraph itself. */
export const APART = /^(?:w:(?:pPr|rPr|sdtPr|del|moveFrom|drawing|pict|object)|mc:AlternateContent)$/u;
const OBJECTS = /^(?:w:drawing|w:pict|w:object|mc:AlternateContent)$/u;
/** A drawing, or the end of a page. */
export const isThing = ({ name, attributes }: XmlElement): boolean =>
  OBJECTS.test(name) || (name === "w:br" && attributes["w:type"] === "page");
/** A run that holds one. */
export const isObject = (run: XmlElement): boolean => childElements(run).some(isThing);
export const STARTS = /^w:(?:bookmarkStart|commentRangeStart|permStart)$/u;
export const ENDS = /^w:(?:bookmarkEnd|commentRangeEnd|permEnd)$/u;

/** The runs of a paragraph, whatever holds them; those that were deleted are left out. */
export function* runsIn(parent: XmlElement, isLink = false): Generator<{ run: XmlElement; isLink: boolean }> {
  for (const element of childElements(parent))
    if (element.name === "w:r") yield { run: element, isLink };
    else if (!APART.test(element.name)) yield* runsIn(element, isLink || element.name === "w:hyperlink");
}

export const wordsIn = (run: XmlElement): string => childElements(run, "w:t").map(textOf).join("");

export const isNote = ({ name }: XmlElement): boolean => /^w:(?:foot|end)noteReference$/u.test(name);
/** A run with only some of what it holds, in its look. */
export const only = (run: XmlElement, keeps: (e: XmlElement) => boolean): XmlElement => ({
  ...run,
  children: childElements(run).filter((e) => e.name === "w:rPr" || keeps(e)),
});

/** What a paragraph holds that is not its words: the marks of its notes, its drawings, and whether these come first. */
export function keptIn(paragraph: XmlElement): {
  called: Map<string, XmlElement>;
  objects: XmlElement[];
  isBefore: boolean;
} {
  const runs = [...runsIn(paragraph)].map(({ run }) => run);
  const marks = runs.flatMap((run) =>
    childElements(run)
      .filter(isNote)
      .map(({ name, attributes }, _, all) => {
        const id = attributes["w:id"] ?? "";
        const mark = all.length === 1 ? only(run, isNote) : only(run, (e) => e.attributes["w:id"] === id);
        return [`${name.startsWith("w:end") ? "e" : ""}${id}`, mark] as const;
      }),
  );
  const first = runs
    .flatMap((run) => childElements(run))
    .find((e) => isThing(e) || (e.name === "w:t" && textOf(e)));
  return {
    called: new Map(marks),
    objects: runs.filter(isObject).map((run) => only(run, isThing)),
    isBefore: first !== undefined && isThing(first),
  };
}
