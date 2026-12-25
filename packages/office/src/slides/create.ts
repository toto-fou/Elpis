// SPDX-License-Identifier: MIT
/** packages/office/src/slides/create.ts — a new deck from the slides asked or from a Markdown outline, in our design or in that of a template. */
import { readTheme } from "../design/theme";
import type { Context } from "../input/context";
import { choose, flag, isEmpty, plainText } from "../input/fields";
import type { Fields, Notes } from "../input/fields";
import { writeProperties } from "../ooxml/properties";
import { withoutMarks } from "../text/inline";
import { chooseLanguage } from "../text/language";
import { legible } from "../text/legible";
import { drawSlides, numberSections } from "./content/compose";
import { askedSlides } from "./content/request";
import { OfficeError } from "../input/error";
import { Deck } from "./deck";
import { summaryOf } from "./read";

const SIZE_NAMES = {
  "16:9": ["16_9", "169", "wide", "widescreen", "large"],
  "4:3": ["4_3", "43", "standard", "classic"],
  "16:10": ["16_10", "1610"],
  a4: ["a4_portrait", "portrait"],
  a4_landscape: ["a4_paysage", "paysage", "landscape"],
} as const;

/** The design of the template a call names; what is wrong with it is said of it, not of the deck. */
async function templateOf(name: string, file: Context["file"]): Promise<Deck> {
  try {
    return Deck.fromTemplate(await file(name));
  } catch (error) {
    if (!(error instanceof OfficeError)) throw error;
    const { code, fix, message } = error;
    throw new OfficeError(`template '${name}': ${message}`, { code, ...(fix ? { fix } : {}) });
  }
}

/** Builds the deck a request describes. */
export async function createDeck(
  given: Fields,
  context: Context,
  notes: Notes,
): Promise<{ bytes: Uint8Array; answer: Fields }> {
  const request = legible(given, notes);
  const { now, chart, file } = context;
  const { slides: asked, markdown, title, size } = request;
  const language = chooseLanguage(request["lang"], notes, title, asked, markdown);
  const slides = askedSlides(asked, markdown, { language, notes, chart });
  numberSections(slides);
  const template = plainText(request["template"]);
  const wanted = choose(size, SIZE_NAMES, notes, "size");
  const base = template ? await templateOf(template, file) : null;
  if (base && (wanted || !isEmpty(request["theme"])))
    notes.warn("the template decides of the size, the colours and the fonts: 'size' and 'theme' are ignored");
  const theme = readTheme(base ? "" : request["theme"], notes, base?.palette);
  const deck = base ?? Deck.create(theme, language, wanted ?? "16:9");
  const footer = plainText(request["footer"]);
  await drawSlides(slides, {
    deck,
    theme,
    language,
    notes,
    context,
    isOurs: base?.palette.isOurs ?? true,
    footer,
    numbered: flag(request["slide_numbers"], true),
  });
  const places = deck.slides.flatMap((slide) => deck.layoutOf(slide)?.places ?? []);
  for (const [type, name, isAsked] of [
    ["ftr", "footer", footer !== ""],
    ["sldNum", "slide_numbers", flag(request["slide_numbers"])],
  ] as const)
    if (isAsked && places.every((place) => place.type !== type))
      notes.warn(`'${name}' is not shown: the layouts of these slides have no place for it`);
  const name = plainText(title) || withoutMarks(slides[0]?.title ?? "");
  writeProperties(deck.file, { title: name, author: plainText(request["author"]), language }, now);
  const { outline, ...rest } = summaryOf(deck);
  // The slides of the call keep their numbers, unless one goes on over several.
  const isSame = !isEmpty(asked) && deck.slides.length === slides.length;
  const answer = isSame ? rest : { ...rest, outline };
  return { bytes: await deck.save(), answer };
}
