// SPDX-License-Identifier: MIT
/** packages/office/src/slides/operations/slides.ts — changes to the slides of a deck: some added, deleted, moved or copied, and the notes of who speaks. */
import { wholeNumber } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { drawSlides } from "../content/compose";
import { writeNotes } from "../content/notes";
import { askedSlides } from "../content/request";
import type { SlideEntry } from "../deck";
import { operation, textIn } from "./editor";
import type { Editor } from "./editor";

export const SLIDE = ["slide_number", "diapo", "slide_index", "n", "index", "page", "numero"];
const AFTER = ["after_slide", "apres"];
const BEFORE = ["avant", "before_slide"];
const EXAMPLES = {
  add: {
    op: "add_slides",
    after: 3,
    slides: [{ layout: "bullets", title: "Next steps", bullets: ["Hire", "Ship"] }],
  },
  delete: { op: "delete_slide", slide: 4 },
  move: { op: "move_slide", slide: 4, before: 2 },
  duplicate: { op: "duplicate_slide", slide: 2 },
  notes: { op: "notes", slide: 2, text: "Thank the team first" },
};

const add = operation({
  names: ["add", "add_slide", "insert", "insert_slides", "insert_slide", "append", "ajouter", "new_slide"],
  fields: {
    slides: ["slide", "diapos", "content", "new_slides"],
    markdown: ["md", "outline", "text"],
    after: [...AFTER, "position", "at", "where"],
    before: BEFORE,
  },
  signs: ["slides", "markdown"],
  run: async (editor, asked) => {
    const { shop, language, notes, context } = editor;
    if (!asked.has("markdown")) asked.required("slides", EXAMPLES.add);
    const { slides, markdown } = asked.fields;
    const wanted = askedSlides(slides, markdown, { language, notes, chart: context.chart });
    let count = 0;
    await editor.place(asked, async (before) => {
      count = await drawSlides(wanted, shop, before);
    });
    return `${count} slide(s) added`;
  },
});

const remove = operation({
  names: ["delete", "remove", "remove_slide", "delete_slides", "supprimer", "del"],
  fields: { slide: [...SLIDE, "slides"] },
  run: (editor, asked) => {
    const slides = editor.slidesIn(asked.required("slide", EXAMPLES.delete), asked);
    editor.remove(slides);
    return `${slides.length} slide(s) deleted`;
  },
});

/** Moves slides beside another one, or to a position in the deck. */
async function moveTo(
  editor: Editor,
  slides: readonly SlideEntry[],
  asked: Asked<"to" | "before" | "after">,
): Promise<void> {
  const others = editor.slides.filter((other) => !slides.some(({ element }) => element === other.element));
  const to = wholeNumber(asked.fields["to"]);
  if (asked.has("to") && (to === null || to < 1 || to > others.length + 1))
    throw asked.refuse(`position ${asked.text("to")} is outside 1 to ${others.length + 1}`, {
      code: "bad_index",
      example: EXAMPLES.move,
    });
  const put = (before?: SlideEntry): void => {
    for (const slide of slides) editor.move(slide, to === null ? before : others[to - 1]);
  };
  await editor.place(asked, put, slides);
}

const move = operation({
  names: ["move", "reorder", "deplacer", "move_to"],
  fields: {
    slide: [...SLIDE, "from", "slides"],
    to: ["position", "new_position", "vers", "target"],
    after: AFTER,
    before: BEFORE,
  },
  run: async (editor, asked) => {
    const slides = editor.slidesIn(asked.required("slide", EXAMPLES.move), asked);
    if (!asked.has("to", "after")) asked.required("before", EXAMPLES.move);
    await moveTo(editor, slides, asked);
    return `slide ${asked.text("slide")} moved`;
  },
});

const duplicate = operation({
  names: ["duplicate", "copy", "copy_slide", "dupliquer", "clone"],
  fields: { slide: SLIDE, to: ["position", "vers"], after: AFTER, before: BEFORE },
  run: async (editor, asked) => {
    const copy = editor.deck.duplicate(editor.slide(asked.required("slide", EXAMPLES.duplicate), asked));
    if (asked.has("to", "after", "before")) await moveTo(editor, [copy], asked);
    return `copy of slide ${asked.text("slide")} at ${editor.numberOf(copy)}`;
  },
});

const notes = operation({
  names: ["set_notes", "speaker_notes", "notes_orateur", "add_notes"],
  fields: { slide: SLIDE, text: ["notes", "note", "texte", "content", "value"] },
  signs: ["notes", "note", "speaker_notes"],
  run: (editor, asked) => {
    const { part } = editor.slide(asked.required("slide", EXAMPLES.notes), asked);
    writeNotes(editor.deck, part, textIn(asked, "text", EXAMPLES.notes), editor.language);
    return `notes of slide ${asked.text("slide")} written`;
  },
});

export const slideOperations = {
  add_slides: add,
  delete_slide: remove,
  move_slide: move,
  duplicate_slide: duplicate,
  notes,
};
