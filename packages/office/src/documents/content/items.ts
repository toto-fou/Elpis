// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/items.ts — what the blocks of a Markdown text are in a document: a table with the caption typed beside it, a callout with its title, a quote with its author, the names links lead to. */
import type { Tokens } from "marked";

import { fold } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { descendants } from "../../ooxml/xml";
import { inlineRuns, withoutMarks } from "../../text/inline";
import type { Run } from "../../text/inline";
import type { Language } from "../../text/language";
import { isList, readBlocks, readTags } from "../../text/markdown";
import type { Block, FigureToken, NoteToken, Tags, ZoneToken } from "../../text/markdown";
import type { CalloutKind } from "../design/styles";
import type { WordFile } from "../document";
import { bookmarkOf } from "./text";
import type { Words } from "./text";

/** A caption typed by hand beside a table or a figure: "Table 3: Sales by region". */
const CAPTION =
  /^(table|tableau|tabelle|tabla|tabella|fig(?:ure|ura|\.)?|graph(?:ique)?|chart|abb(?:ildung|\.)|gr[aá]fico)(?:\s*n[°o]?)?\s*(\d+)?\s*[:.–—-]\s*(\S[^\n]*)$/iu;
const CONTENTS =
  /^(?:sommaire|table_des_matieres|(?:table_of_)?contents|inhalt(?:sverzeichnis)?|indice|contenido)$/u;
const AUTHOR = /\n+[ \t]*(?:[–—]|--?)[ \t]*([^\n]+)\s*$/u;
const CALLOUT = /^\s*\[!(\w+)\][-+]?[ \t]*([^\n]*)(?:\n|$)/u;
/** The same said in bold: "**Warning:** do not…". */
const LABELLED = /^[^\p{L}*[\n]{0,4}\*\*(\p{L}[\p{L}’' ]{2,20}?)\s*(?::\s*\*\*|\*\*\s*:)\s*/u;
const CALLOUTS: Readonly<Record<string, CalloutKind>> = {
  note: "note",
  info: "note",
  information: "note",
  remarque: "note",
  tip: "tip",
  conseil: "tip",
  astuce: "tip",
  success: "tip",
  important: "important",
  warning: "warning",
  attention: "warning",
  avertissement: "warning",
  caution: "caution",
  danger: "caution",
  error: "caution",
};

export interface Caption {
  text: string;
  label: string;
  /** The number it was typed with. */
  number?: number | undefined;
  /** What it says of the columns and the rows of its table. */
  tags?: Tags;
}

export interface Item {
  block: Block;
  caption?: Caption;
}

/** Whether a block has a place in the text. */
export const isWritten = ({ type }: Block): boolean => type !== "space" && type !== "note" && type !== "def";

/** A caption typed in a paragraph of its own, and what it says it names. */
interface Typed {
  kind: "table" | "figure";
  caption: Caption;
}

function typedCaption(block: Block): Typed | null {
  // A long text is not a caption: its marks are not worth reading.
  if (block.type !== "paragraph" || block.raw.length > 600) return null;
  const text = withoutMarks((block as Tokens.Paragraph).text).trim();
  const [, name = "", number, words = ""] = (text.length < 240 && CAPTION.exec(text)) || [];
  if (!words) return null;
  const [, said = words, about = ""] = /^(.*?)\s*\{([^{}]*)\}$/u.exec(words) ?? [];
  const tags = readTags(about);
  return {
    kind: /^tab/iu.test(name) ? "table" : "figure",
    caption: { text: said, label: tags.label, number: number ? Number(number) : undefined, tags },
  };
}

const isShown = (block: Block | undefined): boolean => block?.type === "table" || block?.type === "figure";
/** How well a caption suits a block: by its name, for want of better, or not at all. */
const fit = (typed: Typed, block: Block | undefined): number =>
  block?.type === typed.kind ? 2 : isShown(block) ? 1 : 0;

/** The blocks to write, each table and figure with the caption typed above or below it. */
export function readItems(blocks: readonly Block[]): Item[] {
  const items: Item[] = [];
  const written = blocks.filter(isWritten);
  const captions = written.map((block, i) =>
    isShown(written[i - 1]) || isShown(written[i + 1]) ? typedCaption(block) : null,
  );
  /** Whether this caption and those that follow each come after what they name: the last one is under it. */
  const isUnder = (at: number): boolean => {
    const typed = captions[at];
    return typed ? fit(typed, written[at + 1]) === 0 || isUnder(at + 2) : false;
  };
  for (const [i, block] of written.entries()) {
    const [last, next, typed] = [items.at(-1), written[i + 1], captions[i]];
    if (last?.block === block) continue;
    if (!typed) {
      items.push({ block });
      continue;
    }
    const [above, under] = [last?.caption ? 0 : fit(typed, last?.block), fit(typed, next)];
    // Between two, it is that of the figure above it or of the table under it.
    const isOfLast = above > under || (above === under && (typed.kind === "figure" || isUnder(i)));
    if (last && above > 0 && isOfLast) last.caption = typed.caption;
    else if (next && under > 0) items.push({ block: next, caption: typed.caption });
    else items.push({ block });
  }
  return items;
}

interface Heading {
  text: string;
  label: string;
  /** It is the title of the table of contents, not one of its entries. */
  isContents: boolean;
}

export function readHeading({ text: typed }: Pick<Tokens.Heading, "text">): Heading {
  const [, text = typed, label = ""] = /^(.*?)\s*\{#([\p{L}\p{N}_:.-]+)[^{}]*\}$/u.exec(typed) ?? [];
  return { text, label, isContents: CONTENTS.test(fold(withoutMarks(text))) };
}

export interface Quote {
  /** A callout and its title; null for the words of someone. */
  callout: { kind: CalloutKind; title: string } | null;
  author: string;
  blocks: Block[];
}

/** The callout a name stands for: "warning", "Attention"… */
export const calloutKind = (name: string): CalloutKind | undefined => CALLOUTS[fold(name)];

export function readQuote({ text }: Tokens.Blockquote): Quote {
  const inner = (content: string): Block[] => readBlocks(content).filter(isWritten);
  const [head = "", name = "", title = ""] = CALLOUT.exec(text) ?? [];
  if (head)
    return {
      callout: { kind: calloutKind(name) ?? "note", title: title.trim() },
      author: "",
      blocks: inner(text.slice(head.length)),
    };
  const [label = "", said = ""] = LABELLED.exec(text) ?? [];
  const kind = calloutKind(said);
  if (kind) {
    const rest = text.slice(label.length).replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
    return { callout: { kind, title: said }, author: "", blocks: inner(rest) };
  }
  const [signature = "", author = ""] = AUTHOR.exec(text) ?? [];
  return { callout: null, author, blocks: inner(text.slice(0, text.length - signature.length)) };
}

/** What the words of a text lead to. */
export interface Links {
  notes: Map<string, readonly Run[]>;
  /** The notes the text called. */
  called: Set<string>;
  /** Bookmarks there are, or will be. */
  names: Set<string>;
  /** Headings that need one, being linked to. */
  headings: Set<string>;
}

/** The names a document gives already. */
export const namesIn = (document: WordFile): string[] =>
  [...descendants(document.body, "w:bookmarkStart")].map((mark) => mark.attributes["w:name"] ?? "");

export function readLinks(blocks: readonly Block[], known: Iterable<string>): Links {
  const raw = blocks.map((block) => block.raw).join("");
  const linked = new Set([...raw.matchAll(/\]\(#([^)\s]+)\)/gu)].map(([, name = ""]) => bookmarkOf(name)));
  const links: Links = { notes: new Map(), called: new Set(), names: new Set(known), headings: new Set() };
  const titles: string[] = [];
  const visit = (all: readonly Block[]): void => {
    for (const block of all)
      if (block.type === "note")
        links.notes.set((block as NoteToken).id, inlineRuns((block as NoteToken).text));
    for (const { block, caption } of readItems(all)) {
      let label = caption?.label ?? (block.type === "figure" ? (block as FigureToken).label : "");
      if (block.type === "zone") visit((block as ZoneToken).tokens);
      else if (block.type === "blockquote") visit(readQuote(block as Tokens.Blockquote).blocks);
      else if (isList(block)) for (const { tokens } of block.items) visit(tokens);
      else if (block.type === "heading") {
        const heading = readHeading(block as Tokens.Heading);
        ({ label } = heading);
        titles.push(bookmarkOf(withoutMarks(heading.text)));
      }
      if (label) links.names.add(bookmarkOf(label));
    }
  };
  visit(blocks);
  for (const name of titles)
    if (linked.has(name) && !links.names.has(name)) {
      links.names.add(name);
      links.headings.add(name);
    }
  return links;
}

/** How words are written when some lead elsewhere: what leads to nothing is said. */
export const linkedWords = (
  document: WordFile,
  language: Language,
  notes: Notes,
  { notes: texts, called, names }: Pick<Links, "notes" | "called"> & { names: Pick<Set<string>, "has"> },
): Words => ({
  document,
  language,
  noteOf: (id) => {
    called.add(id);
    const text = texts.get(id);
    if (!text) notes.warn(`[^${id}] calls no note: add its text, "[^${id}]: …"`);
    return text;
  },
  isNamed: (label) => {
    const isKnown = names.has(bookmarkOf(label));
    if (!isKnown) notes.warn(`'${label}' names nothing: give {#${label}} to a figure, a table or a heading`);
    return isKnown;
  },
});
