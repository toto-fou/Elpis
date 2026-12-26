// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/markdown.ts — a deck written as a Markdown outline, as the slides it stands for: a heading starts a slide, the blocks under it fill it. */
import type { Tokens } from "marked";

import type { Fields, Notes } from "../../input/fields";
import { isList, readBlocks } from "../../text/markdown";
import type { Block, FigureToken } from "../../text/markdown";

const NOTES = /^(?:speaker )?notes?\s*:\s*/iu;

/** A slide being read: its heading and the blocks under it. */
interface Draft {
  depth: number;
  title: string;
  blocks: Block[];
}

/** The blocks cut into slides: at each heading of level 1 or 2, and at each rule. */
function cut(blocks: readonly Block[]): Draft[] {
  const drafts: Draft[] = [];
  const start = (depth: number, title: string): Draft => {
    const draft: Draft = { depth, title, blocks: [] };
    drafts.push(draft);
    return draft;
  };
  let current: Draft | null = null;
  for (const block of blocks) {
    const heading = block.type === "heading" ? (block as Tokens.Heading) : null;
    if (block.type === "hr") current = null;
    else if (heading && heading.depth <= 2) current = start(heading.depth, heading.text);
    else if (block.type !== "space") (current ??= start(2, "")).blocks.push(block);
  }
  return drafts;
}

function listPoints(list: Tokens.List, level: number): Fields[] {
  // A list that does not count from 1 says its numbers as they are written: "2026. A good year".
  const isSaid = list.ordered && Number(list.start) > 1;
  return list.items.flatMap((item) => {
    const nested = item.tokens.filter(isList);
    const text = item.tokens
      .filter((t) => t.type !== "list" && t.type !== "space")
      .map((t) => ("text" in t && typeof t.text === "string" ? t.text : t.raw).trim())
      .join(" ");
    const [number = ""] = (isSaid && /^\s*\d+/u.exec(item.raw)) || [];
    const said = number ? `${number.trim()}. ${text}` : text;
    return [{ text: said, level }, ...nested.flatMap((inner) => listPoints(inner, level + 1))];
  });
}

/** The fields the blocks of a slide give. */
function fieldsOf({ title, blocks }: Draft, remarks: Notes): Fields {
  const fields: Fields = title ? { title } : {};
  const points: Fields[] = [];
  const texts: string[] = [];
  const notes: string[] = [];
  const quotes: string[] = [];
  let isListed = false;
  /** A slide shows one table, one chart, one picture: the first. */
  const show = (name: "table" | "chart" | "image", more: Fields): void => {
    if (name in fields) remarks.warn(`slide '${title}': only its first ${name} is shown`);
    else Object.assign(fields, more);
  };
  for (const block of blocks)
    switch (block.type) {
      case "list":
        isListed = true;
        points.push(...listPoints(block as Tokens.List, 0));
        break;
      case "heading":
        isListed = true;
        points.push({ text: (block as Tokens.Heading).text, bold: true });
        break;
      case "table": {
        const { header, rows } = block as Tokens.Table;
        const table = { header: header.map((c) => c.text), rows: rows.map((r) => r.map((c) => c.text)) };
        show("table", { table });
        break;
      }
      case "figure": {
        const { chart, data, path, caption } = block as FigureToken;
        if (chart || data) show("chart", { chart: data ?? `!${chart}` });
        else show("image", { image: path, ...(caption ? { caption } : {}) });
        break;
      }
      case "blockquote":
        quotes.push((block as Tokens.Blockquote).text.trim());
        break;
      case "code":
        texts.push(...(block as Tokens.Code).text.split("\n").map((line) => `\`${line}\``));
        break;
      default: {
        const text = block.raw.trim();
        if (NOTES.test(text)) notes.push(text.replace(NOTES, ""));
        else if (points.length > 0) points.push({ text });
        else texts.push(text);
      }
    }
  if (isListed) fields["bullets"] = [...texts.map((text) => ({ text })), ...points];
  else if (texts.length > 0) fields["text"] = texts.join("\n");
  if (quotes.length > 0) fields["quoted"] = quotes.join("\n");
  if (notes.length > 0) fields["notes"] = notes.join("\n");
  return fields;
}

/** Two headings of level 3 with a list each are two sides to compare; the notes and the quotes under them are those of the slide. */
function sidesOf({ title, blocks }: Draft, remarks: Notes): Fields | null {
  const heads = blocks.flatMap((b, i) => (b.type === "heading" ? [i] : []));
  if (heads.length !== 2 || heads[0] !== 0) return null;
  const [said, quoted]: [unknown[], unknown[]] = [[], []];
  const side = (from: number, to?: number): Fields => {
    const [heading, ...rest] = blocks.slice(from, to);
    const { notes, quoted: quote, ...fields } = fieldsOf({ depth: 3, title, blocks: rest }, remarks);
    said.push(notes ?? []);
    quoted.push(quote ?? []);
    return { ...fields, title: (heading as Tokens.Heading).text };
  };
  const sides = { left: side(0, heads[1]), right: side(heads[1] ?? 0) };
  return { ...sides, notes: said.flat().join("\n"), takeaway: quoted.flat().join(" ") };
}

/** The slides an outline describes, as the fields a model would send; `remarks` tells what they cannot show. */
export function outlineSlides(markdown: string, remarks: Notes): Fields[] {
  return cut(readBlocks(markdown)).map((draft, i) => {
    const sides = sidesOf(draft, remarks);
    if (sides) return { layout: "comparison", title: draft.title, ...sides };
    const { quoted, ...fields } = fieldsOf(draft, remarks);
    const names = Object.keys(fields).filter((name) => name !== "title" && name !== "notes");
    const isPlain = names.length === 0 || (names.length === 1 && names[0] === "text");
    if (draft.depth === 1 && isPlain && quoted === undefined) {
      const { text, ...rest } = fields;
      return { layout: i === 0 ? "title" : "section", ...rest, ...(text ? { subtitle: text } : {}) };
    }
    if (typeof quoted !== "string") return names.length === 0 ? { layout: "section", ...fields } : fields;
    if (names.length > 0) return { ...fields, takeaway: quoted.replaceAll("\n", " ") };
    const [, text = quoted, author] = /^([\s\S]*?)(?:\n+\s*(?:[-–—]+\s*)([^\n]+))?$/u.exec(quoted) ?? [];
    return {
      layout: "quote",
      text: text.replaceAll("\n", " "),
      ...(author ? { author } : {}),
      ...fields,
    };
  });
}
