// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/notes.ts — the speaker notes of a slide: read, written, and the notes master a deck needs to hold them. */
import { geometry, position } from "../../design/box";
import type { Box } from "../../design/box";
import { colorMap, THEME_TYPE, themePart } from "../../design/theme-part";
import { readTheme } from "../../design/theme";
import { Notes } from "../../input/fields";
import { child, childElements, path, put, removeChildren, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import type { Language } from "../../text/language";
import { shapeText } from "../deck";
import type { Deck } from "../deck";
import { placeholderOf } from "../design/layouts";
import { MASTER_COLORS, NOTES_MASTER_TYPE, NOTES_TYPE, PRESENTATION_ORDER } from "../design/master";

const NAMES = { sldImg: "Slide Image", body: "Notes" } as const;

/** A place of a notes page: the picture of the slide, or the text. */
function place(type: keyof typeof NAMES, id: number, box: Box | null, text: XmlElement[] = []): XmlElement {
  const locks = type === "sldImg" ? { noGrp: 1, noRot: 1, noChangeAspect: 1 } : { noGrp: 1 };
  return x("p:sp", null, [
    x("p:nvSpPr", null, [
      x("p:cNvPr", { id, name: `${NAMES[type]} ${id - 1}` }),
      x("p:cNvSpPr", null, x("a:spLocks", locks)),
      x("p:nvPr", null, x("p:ph", { type, idx: type === "body" ? 1 : null })),
    ]),
    x("p:spPr", null, box ? [position("a:xfrm", box), geometry("rect")] : null),
    type === "body" ? x("p:txBody", null, x("a:bodyPr"), x("a:lstStyle"), text) : null,
  ]);
}

const tree = (...shapes: XmlElement[]): XmlElement =>
  x(
    "p:cSld",
    null,
    x("p:spTree", null, [
      x("p:nvGrpSpPr", null, x("p:cNvPr", { id: 1, name: "" }), x("p:cNvGrpSpPr"), x("p:nvPr")),
      x("p:grpSpPr"),
      shapes,
    ]),
  );

const lines = (text: string, language: Language): XmlElement[] =>
  text
    .split("\n")
    .map((line) =>
      x("a:p", null, line ? x("a:r", null, x("a:rPr", { lang: language }), x("a:t", null, line)) : null),
    );

/** The notes master of a deck, created when it has none. */
function notesMaster({ file, main }: Deck, language: Language): string {
  const known = file.first(main, "notesMaster");
  if (known !== undefined) return known;
  const part = "ppt/notesMasters/notesMaster1.xml";
  const [picture, words] = [
    { x: 54, y: 60, width: 432, height: 243 },
    { x: 54, y: 324, width: 432, height: 330 },
  ];
  file.set(
    part,
    x("p:notesMaster", null, [
      tree(
        place("sldImg", 2, picture),
        place("body", 3, words, lines("Click to edit Master text styles", language)),
      ),
      colorMap(false),
      x("p:notesStyle", null, x("a:lvl1pPr", { marL: 0, algn: "l" }, x("a:defRPr", { sz: 1200 }))),
    ]),
    NOTES_MASTER_TYPE,
  );
  // A notes master carries a theme of its own: notes are printed on white paper.
  const theme = file.set(
    file.free("ppt/theme/theme{n}.xml"),
    themePart(readTheme("", new Notes())),
    THEME_TYPE,
  );
  file.relate(part, "theme", theme);
  const list = x(
    "p:notesMasterIdLst",
    null,
    x("p:notesMasterId", { "r:id": file.relate(main, "notesMaster", part) }),
  );
  put(file.edit(main), list, PRESENTATION_ORDER);
  return part;
}

const bodyOf = (root: XmlElement): XmlElement | undefined =>
  childElements(path(root, "p:cSld", "p:spTree"), "p:sp").find(
    (shape) => placeholderOf(shape)?.["type"] === "body",
  );

export function readNotes({ file }: Deck, slide: string): string {
  const part = file.first(slide, "notesSlide");
  const body = part === undefined ? undefined : bodyOf(file.xml(part));
  return body ? shapeText(body).trim() : "";
}

/** Replaces the notes of a slide. */
export function writeNotes(deck: Deck, slide: string, text: string, language: Language): void {
  const { file } = deck;
  const known = file.first(slide, "notesSlide");
  const body = known === undefined ? undefined : child(bodyOf(file.edit(known)), "p:txBody");
  if (body) {
    removeChildren(body, (e) => e.name === "a:p");
    body.children.push(...lines(text, language));
    return;
  }
  const master = notesMaster(deck, language);
  const part = known ?? file.free("ppt/notesSlides/notesSlide{n}.xml");
  file.set(
    part,
    x("p:notes", null, [
      tree(place("sldImg", 2, null), place("body", 3, null, lines(text, language))),
      MASTER_COLORS,
    ]),
    NOTES_TYPE,
  );
  file.relate(part, "notesMaster", master);
  file.relate(part, "slide", slide);
  file.relate(slide, "notesSlide", part);
}
