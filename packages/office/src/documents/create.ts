// SPDX-License-Identifier: MIT
/** packages/office/src/documents/create.ts — a new document from a Markdown text, in our design or in that of a template. */
import type { Tokens } from "marked";

import { readTheme } from "../design/theme";
import type { Context } from "../input/context";
import { OfficeError } from "../input/error";
import { flag, fold, isEmpty, isFields, plainText, wholeNumber } from "../input/fields";
import type { Fields, Notes } from "../input/fields";
import { writeProperties } from "../ooxml/properties";
import { childElements, isElement, removeChildren } from "../ooxml/xml";
import { inlineRuns } from "../text/inline";
import { chooseLanguage } from "../text/language";
import { legible } from "../text/legible";
import { readBlocks } from "../text/markdown";
import type { Block } from "../text/markdown";
import { writeBlocks } from "./content/blocks";
import { refreshContents } from "./content/contents";
import { renumber } from "./content/fields";
import { coverPage, titleBlock } from "./content/front";
import { furnish, setCoverApart } from "./content/furniture";
import { isWritten, readHeading } from "./content/items";
import { putInSection, readPage, sectionElement } from "./content/sections";
import { TextWriter } from "./content/text";
import { propertiesOf, sectionIn } from "./design/look";
import { BODY_SIZE } from "./design/styles";
import { pageOf, WordFile } from "./document";
import { summaryOf } from "./read";

const EXAMPLE = {
  path: "reports/summary.docx",
  title: "2026 Summary",
  content: "# Summary\n\nRevenue grows by **12%**.\n\n## Details\n\n- Point 1\n- Point 2",
};

/** The text as it is meant: out of the fence it may come in, with real ends of line. */
function readContent(value: unknown): string {
  const text = plainText(value).trim();
  const [, meant = text] = /^```(?:markdown|md)[ \t]*\n([\s\S]*?)\n```$/u.exec(text) ?? [];
  // "C:\new" is a path, not two lines.
  const isEscaped = /(?:[.!?;]|(?<!\b\p{L}):)\\n|\\n(?:\\n|\s*(?:#|[-*+>|]|\d+[.)]\s|```|:::|!\[))/u.test(
    meant,
  );
  return meant.includes("\n") || !isEscaped ? meant : meant.replaceAll(String.raw`\n`, "\n");
}

const isHeading = (block: Block | undefined): block is Tokens.Heading => block?.type === "heading";

/** The words of a heading alone: neither its name nor the notes it calls. */
const wordsOf = (heading: Tokens.Heading): string =>
  inlineRuns(readHeading(heading).text)
    .map((run) => (run.note === undefined ? run.text : ""))
    .join("")
    .trim();

/** The title of the document: the one asked, or the only heading of the highest level when the text opens with it. */
function readTitle(blocks: Block[], asked: string): { title: string; blocks: Block[]; shift: number } {
  const first = blocks.find(isWritten);
  const headings = blocks.filter(isHeading);
  const highest = Math.min(...headings.map(({ depth }) => depth));
  const isAlone = headings.filter(({ depth }) => depth === highest).length === 1;
  const said = isHeading(first) && first.depth === highest && isAlone ? wordsOf(first) : "";
  const isTitle = said !== "" && (!asked || fold(said) === fold(asked));
  const left = isTitle ? blocks.filter((block) => block !== first) : blocks;
  const levels = left.filter(isHeading).map(({ depth }) => depth);
  return {
    title: asked || (isTitle ? said : ""),
    blocks: left,
    shift: levels.length > 0 ? Math.min(...levels) - 1 : 0,
  };
}

/** The size of the text a theme asks, in points, and the rest of the theme. */
function sizeApart(theme: unknown, notes: Notes): readonly [size: number, look: unknown] {
  if (!isFields(theme)) return [BODY_SIZE, theme];
  const named = Object.keys(theme).find((name) => ["font_size", "size", "taille"].includes(fold(name))) ?? "";
  const { [named]: asked, ...look } = theme;
  const size = isEmpty(asked) ? BODY_SIZE : Number.parseFloat(plainText(asked));
  if (size >= 7 && size <= 18) return [size, look];
  notes.warn(`theme.font_size '${plainText(asked)}' is not a size of text: ${BODY_SIZE} points used`);
  return [BODY_SIZE, look];
}

/** A page of its own at the end is the last section of the document, not one before an empty page. */
function settleSections(document: WordFile): void {
  const body = document.edit();
  const elements = body.children.filter(isElement);
  const last = elements.at(-2);
  const section = sectionIn(last);
  if (!last || !section) return;
  removeChildren(propertiesOf(last), (e) => e === section);
  const isEmptyLine = childElements(last).length === 1;
  body.children = [...elements.slice(0, isEmptyLine ? -2 : -1), section];
}

/** Builds the document a request describes. */
export async function createDocument(
  given: Fields,
  context: Context,
  notes: Notes,
): Promise<{ bytes: Uint8Array; answer: Fields }> {
  const request = legible(given, notes);
  const text = (name: string): string => plainText(request[name]).trim();
  const content = readContent(request["content"]);
  if (!content && !text("title"))
    throw new OfficeError("content is empty", {
      code: "empty_content",
      fix: "content = the document text in Markdown (# headings, lists, tables, **bold**…)",
      example: EXAMPLE,
    });
  const language = chooseLanguage(request["lang"], notes, text("title"), text("subtitle"), content);
  const { title, blocks, shift } = readTitle(readBlocks(content), text("title"));
  const front = { title, subtitle: text("subtitle"), author: text("author"), date: text("date") };
  const template = text("template");
  let document: WordFile;
  if (template) {
    if (!isEmpty(request["theme"]))
      notes.warn("the template decides of the colours and the fonts: 'theme' is ignored");
    document = WordFile.open(await context.file(template));
    document.file.makePlain();
    document.clear();
    document.styles.speak(language);
    if (!isEmpty(request["page"]))
      for (const element of childElements(sectionElement(readPage(request["page"], notes))))
        if (element.name !== "w:cols") putInSection(document.section, element);
  } else {
    const section = sectionElement(readPage(request["page"], notes));
    const [size, look] = sizeApart(request["theme"], notes);
    document = WordFile.create(readTheme(look, notes), language, section, size);
  }
  const { section } = document;
  const wantsCover = flag(request["cover"], isFields(request["cover"]));
  const hasCover = wantsCover && title !== "";
  if (wantsCover && !hasCover) notes.warn("a cover needs a title: give 'title'");
  const writer = new TextWriter({ document, language });
  const opening = hasCover ? coverPage(front, writer, pageOf(section)) : titleBlock(front, writer);
  const depth = wholeNumber(request["toc"]);
  if ((flag(request["toc"]) || (depth ?? 0) > 0) && !blocks.some(({ type }) => type === "contents"))
    blocks.unshift({ type: "contents", raw: "" }, ...(hasCover ? [{ type: "newpage", raw: "" }] : []));
  const written = await writeBlocks(
    blocks,
    { document, language, notes, context },
    {
      section,
      isAfter: opening.length > 0,
      isNewPage: hasCover,
      shift,
      depth: Math.min(9, depth && depth > 0 ? depth : 3),
    },
  );
  document.edit().children = [...opening, ...written, section];
  settleSections(document);
  if (hasCover) setCoverApart(document);
  await furnish(
    document,
    {
      header: text("header") || undefined,
      footer: text("footer") || undefined,
      // A template that numbers its pages does it itself.
      numbered:
        isEmpty(request["page_numbers"]) && template ? undefined : flag(request["page_numbers"], true),
      watermark: text("watermark") || undefined,
    },
    language,
    context,
    notes,
  );
  renumber(document);
  refreshContents(document);
  writeProperties(
    document.file,
    { title, subject: front.subtitle, author: front.author, language },
    context.now,
  );
  const answer = summaryOf(document);
  return { bytes: await document.save(), answer };
}
