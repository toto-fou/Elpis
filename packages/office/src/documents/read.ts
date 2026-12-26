// SPDX-License-Identifier: MIT
/** packages/office/src/documents/read.ts — what a document says: its blocks with their numbers, page after page, one of its tables, or the places where some words are. */
import { OfficeError } from "../input/error";
import { isEmpty, plainText, wholeNumber } from "../input/fields";
import type { Fields } from "../input/fields";
import { readProperties } from "../ooxml/properties";
import { childElements, descendants } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import { excerpt, fieldsIn, searchPatterns, unfinishedIn } from "../text/replace";
import { formOf } from "./content/controls";
import { numberedBlocks } from "./content/numbered";
import type { Block } from "./content/numbered";
import { Reader } from "./content/reading";
import { WordFile } from "./document";

const BLOCKS = { shown: 200, most: 1000 };
/** Rows of a table among the blocks, then when it is read alone. */
const ROWS = { shown: 40, alone: 100, most: 500 };
/** A page of blocks holds this many characters for each that is asked. */
const CHARACTERS = 100;
const FOUND_MOST = 50;
const OUTLINE_MOST = 80;
const LEFT_MOST = 10;

type Said = string | string[][];
/** What each block says, by its number. */
type Told = readonly [number: number, said: Said];
type Numbered<T> = Readonly<Record<string, T>>;

const tell = (blocks: readonly Block[], reader: Reader): Told[] =>
  blocks.map((block) => [block.number, reader.describe(block)]);

/** The part that is asked of a long list: where it starts, from 1, and how many it holds. */
const rangeIn = (
  { start, limit }: Fields,
  usual: number,
  most: number,
): { start: number; limit: number } => ({
  start: Math.max(1, wholeNumber(start) ?? 1),
  limit: Math.min(most, Math.max(1, wholeNumber(limit) ?? usual)),
});

/** The headings of a document, by the number of their block. */
function outlineOf({ styles }: WordFile, blocks: readonly Block[], said: readonly Told[]): Fields {
  return Object.fromEntries(
    said
      .filter(([number, text]) => {
        const { kind, elements: [element] = [] } = blocks[number - 1] ?? {};
        return kind === "paragraph" && text && element && styles.levelOf(element) !== null;
      })
      .map(([number, text]) => [number, (text as string).slice(0, 120)]),
  );
}

/** The parts of a document beside its text, by what they are. */
function asides(document: WordFile, reader: Reader): Fields {
  const { file, main } = document;
  const said = { header: new Set<string>(), footer: new Set<string>() };
  for (const { kind, target } of file.relations(main))
    if (kind === "header" || kind === "footer") said[kind].add(reader.aside(file.xml(target), target));
  return Object.fromEntries(
    Object.entries(said).flatMap(([kind, texts]) => {
      const text = [...texts].filter(Boolean).join(" // ");
      return text ? [[kind, text.slice(0, 400)]] : [];
    }),
  );
}

/** The texts of the notes, or of the comments, that were called. */
function called(document: WordFile, reader: Reader): Fields {
  const { file, main } = document;
  const read = (kind: string, name: string, wanted: ReadonlySet<string>, mark = ""): [string, string][] => {
    const part = file.first(main, kind);
    if (part === undefined || wanted.size === 0) return [];
    return childElements(file.xml(part), name).flatMap((one) => {
      const id = mark + (one.attributes["w:id"] ?? "");
      const author = one.attributes["w:author"];
      return wanted.has(id) ? [[id, `${author ? `${author}: ` : ""}${reader.aside(one, part)}`]] : [];
    });
  };
  const notes = [
    ...read("footnotes", "w:footnote", reader.notes),
    ...read("endnotes", "w:endnote", reader.notes, "e"),
  ];
  const comments = read("comments", "w:comment", reader.comments);
  return {
    ...(notes.length > 0 ? { notes: Object.fromEntries(notes) } : {}),
    ...(comments.length > 0 ? { comments: Object.fromEntries(comments) } : {}),
  };
}

/** Changes that wait for someone to accept them. */
function trackedIn(root: XmlElement): Fields {
  const authors = new Set<string>();
  let count = 0;
  for (const { attributes } of descendants(root, ["w:ins", "w:del", "w:moveFrom", "w:moveTo"])) {
    count += 1;
    authors.add(attributes["w:author"] ?? "");
  }
  const by = [...authors].filter(Boolean).join(", ");
  return count > 0 ? { tracked_changes: `${count}${by ? ` by ${by}` : ""}` } : {};
}

/** What a document still has to say: its fields to fill, by name, and the marks left in its blocks. */
function leftIn(said: readonly Told[], around: Fields): Fields {
  const texts = said.map(([number, what]): [number, string] => [
    number,
    typeof what === "string" ? what : what.flat().join("\n"),
  ]);
  const all = [...texts.map(([, text]) => text), ...Object.values(around).map(plainText)];
  const fields = [...new Set(all.flatMap(fieldsIn))];
  const marks = texts.flatMap(([number, text]) => {
    const [mark] = unfinishedIn(text);
    return mark ? [[number, mark]] : [];
  });
  return {
    ...(fields.length > 0 ? { placeholders: fields.slice(0, FOUND_MOST) } : {}),
    ...(marks.length > 0 ? { unfinished: Object.fromEntries(marks.slice(0, FOUND_MOST)) as Fields } : {}),
  };
}

/** A document in a few lines, once it is made or changed: its headings when their numbers have moved, its fields to fill and the first of the texts to write. */
export function summaryOf(document: WordFile, before: readonly Block[] = []): Fields {
  const [blocks, reader] = [numberedBlocks(document), new Reader(document)];
  const said = tell(blocks, reader);
  const isMoved =
    blocks.length !== before.length || blocks.some((b, i) => b.elements[0] !== before[i]?.elements[0]);
  const outline = isMoved ? outlineOf(document, blocks, said) : {};
  const { placeholders, unfinished = {} } = leftIn(said, asides(document, reader));
  const marks = Object.entries(unfinished as Fields);
  return {
    blocks: blocks.length,
    ...(Object.keys(outline).length > 0 ? { outline } : {}),
    ...(placeholders ? { still_to_fill: placeholders } : {}),
    ...(marks.length > 0 ? { still_to_write: Object.fromEntries(marks.slice(0, LEFT_MOST)) } : {}),
    ...(marks.length > LEFT_MOST ? { still_to_write_total: marks.length } : {}),
  };
}

function search(find: string, said: readonly Told[], around: Fields): Fields {
  const [, pattern] = searchPatterns(find);
  const places = [
    ...said.flatMap(([number, what]): [string, string][] =>
      typeof what === "string"
        ? [[String(number), what]]
        : what.flatMap((row, r) =>
            row.map((cell, c): [string, string] => [`${number} row ${r + 1} col ${c + 1}`, cell]),
          ),
    ),
    ...Object.entries(around).flatMap(([name, text]): [string, string][] =>
      typeof text === "string"
        ? [[name, text]]
        : Object.entries(text as Numbered<string>).map(([id, note]) => [`${name} ${id}`, note]),
    ),
  ];
  const found = places.flatMap(([place, text]) => {
    const part = excerpt(text, pattern);
    return part === null ? [] : [[place, part]];
  });
  return {
    found: found.length,
    ...(found.length > 0 ? { matches: Object.fromEntries(found.slice(0, FOUND_MOST)) as Fields } : {}),
  };
}

/** The rows of a table, from one on. */
function readTable(blocks: readonly Block[], reader: Reader, request: Fields): Fields {
  const tables = blocks.filter(({ kind }) => kind === "table");
  const asked = wholeNumber(request["table"]);
  const table =
    tables.find(({ number }) => number === asked) ?? (tables.length === 1 ? tables[0] : undefined);
  if (table === undefined)
    throw new OfficeError(`block ${plainText(request["table"])} is not a table`, {
      code: "bad_index",
      fix:
        tables.length > 0
          ? `the tables are blocks ${tables.map((t) => t.number).join(", ")}`
          : "there is no table",
    });
  const rows = reader.describe(table) as string[][];
  const { start, limit } = rangeIn(request, ROWS.alone, ROWS.most);
  const end = start + limit;
  return {
    table: table.number,
    rows_total: rows.length,
    rows: Object.fromEntries(rows.slice(start - 1, end - 1).map((row, i) => [start + i, row])),
    ...(end <= rows.length ? { more: `start=${end} for the next rows, up to ${rows.length}` } : {}),
  };
}

/** Reads a document. */
export function readDocument(bytes: Uint8Array, request: Fields): Fields {
  const document = WordFile.open(bytes);
  const blocks = numberedBlocks(document);
  const reader = new Reader(document);
  if (!isEmpty(request["table"])) return readTable(blocks, reader, request);
  const find = plainText(request["find"]);
  if (find) {
    const all = tell(blocks, reader);
    return search(find, all, { ...asides(document, reader), ...called(document, reader) });
  }
  const { start, limit } = rangeIn(request, BLOCKS.shown, BLOCKS.most);
  const before = tell(blocks.slice(0, start - 1), reader);
  // Only the notes this page calls are told with it.
  for (const seen of [reader.notes, reader.comments]) seen.clear();
  const content: Record<string, Said | Fields> = {};
  const page: Told[] = [];
  let size = 0;
  for (const block of blocks.slice(start - 1, start - 1 + limit)) {
    if (size > limit * CHARACTERS) break;
    const said = reader.describe(block);
    const { number } = block;
    page.push([number, said]);
    if (said.length === 0) continue;
    const isLong = typeof said !== "string" && said.length > ROWS.shown;
    const shown = isLong ? said.slice(0, ROWS.shown) : said;
    size += typeof shown === "string" ? shown.length : shown.flat().join("").length;
    const more = `table=${number}, start=${ROWS.shown + 1} for the next rows, up to ${said.length}`;
    content[number] = isLong ? { rows: shown, more } : shown;
  }
  const next = start + page.length;
  const isLast = next > blocks.length;
  const rest = {
    content,
    ...(isLast ? {} : { more: `start=${next} for the next blocks, up to ${blocks.length}` }),
    ...called(document, reader),
  };
  // What is said of the whole document is said once.
  if (before.length > 0) return rest;
  const all = [...page, ...tell(blocks.slice(next - 1), reader)];
  const { title } = readProperties(document.file);
  const around = asides(document, reader);
  const form = formOf(document.body);
  const outline = isLast ? [] : Object.entries(outlineOf(document, blocks, all)).slice(0, OUTLINE_MOST);
  return {
    ...(title ? { title } : {}),
    blocks: blocks.length,
    ...(outline.length > 0 ? { outline: Object.fromEntries(outline) } : {}),
    ...rest,
    ...around,
    ...trackedIn(document.body),
    ...leftIn(all, around),
    ...(Object.keys(form).length > 0 ? { form } : {}),
  };
}
