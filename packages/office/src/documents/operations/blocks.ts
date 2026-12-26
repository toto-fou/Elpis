// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/blocks.ts — changes to the blocks of a document: one rewritten in its own look or in another, some added, some taken away. */
import { chartId } from "../../input/context";
import { chartIn, fillChart, unitSaid } from "../../sheets/content/embedded-chart";
import { isChartData, readChartData, saidBeside } from "../../charts/data";
import { flag, isEmpty, plainText, spread, unwrapJson } from "../../input/fields";
import type { Fields } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { childElements, descendants, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { readGrid } from "../../text/grid";
import { inlineRuns, withoutTags } from "../../text/inline";
import type { Run } from "../../text/inline";
import { readBlocks } from "../../text/markdown";
import { putFirst } from "../design/look";
import { captionTail, captionWords, rewriteCaption } from "../content/captions";
import { cellsOf, rowsOf } from "../content/numbered";
import type { Block } from "../content/numbered";
import { Reader } from "../content/reading";
import { readHeading } from "../content/items";
import { boxIn, rewritePoint, tick } from "../content/checkbox";
import { rewriteLines, rewriteParagraph } from "../content/rewriting";
import { isObject, keptIn, runsIn } from "../content/runs";
import { bookmarkOf } from "../content/text";
import { operation } from "./editor";
import type { Editor } from "./editor";
import { rewriteTable } from "./tables";

const NUMBER = "p paragraph paragraph_index index n number paragraphe bloc table callout".split(" ");
const TEXT = ["text", "content", "markdown", "md", "new_text", "value", "texte", "contenu", "blocks"];
const EXAMPLES = {
  set: { op: "set", block: 12, text: "New text of the paragraph" },
  insert: { op: "insert", after: "Results", content: "A new paragraph.\n\n- and a list" },
  delete: { op: "delete", block: 12, to: 14 },
};
/** A chart by its reference, or a picture by its path. */
const FIGURE = /^\s*(?:!?([0-9a-f]{12})|!\[([^\]\n]*)\]\(([^)\n]+)\))\s*$/u;
/** A code sent back in its fence. */
const FENCED = /^\s*(`{3,})[^\n]*\n([\s\S]*?)\n?\1\s*$/u;

/** Text given as one, or as lines. */
const textIn = <Name extends string>(asked: Asked<Name>, name: Name): string => {
  const given = unwrapJson(asked.fields[name]);
  return Array.isArray(given) ? given.map(plainText).join("\n") : plainText(given);
};

/** The blocks an operation names: 12, [3, 5], "12-15", or from one `to` another. */
function blocksIn(editor: Editor, asked: Asked<"block" | "to">): Block[] {
  const given = asked.required("block", EXAMPLES.delete);
  const { to } = asked.fields;
  if (!isEmpty(to)) return editor.between(editor.block(given, asked), editor.block(to, asked));
  return [...new Set(spread(given).map((one) => editor.block(one, asked)))];
}

/** What is sent back of a paragraph without what its reading puts before the words. */
function bareWords(
  { document: { styles }, labels }: Editor,
  block: Block,
  paragraph: XmlElement,
  text: string,
): string {
  const level = styles.levelOf(paragraph);
  const said = text.replace(/^\s*\[(?:title|subtitle|caption|code)\]\s*/iu, "");
  const [, marks = "", words = ""] = /^\s*(#{1,9})\s+([\s\S]*)$/u.exec(said) ?? [];
  const isSame = marks !== "" && (level === 0 || marks.length === level);
  const own = isSame ? words : said;
  const label = `[${labels.get(block) ?? ""}]`;
  const bare = own.trimStart().startsWith(label) ? own.trimStart().slice(label.length).trimStart() : own;
  if (level !== null || bare !== own) return bare;
  return styles.listOf(paragraph) ? own.replace(/^\s*(?:[-*•]|\d{1,3}[.)])\s+/u, "") : own;
}

/** A number typed at the start of a title or of a clause. */
const TYPED = /^\s*\d{1,3}[.)]\s/u;

/** The words of one paragraph; null for what makes several blocks, or one of another kind. */
function oneParagraph(text: string, isNumbered: boolean): Run[] | null {
  const [first, ...others] = readBlocks(text).filter(({ type }) => type !== "space");
  const isOne =
    first === undefined ||
    first.type === "paragraph" ||
    // "<Client>" is a word, not a mark.
    (first.type === "html" && withoutTags(text) === text) ||
    (isNumbered && TYPED.test(text) && !text.trim().includes("\n"));
  return isOne && others.length === 0 ? inlineRuns(text.trim()) : null;
}

/** Puts blocks in the place of a paragraph, with the notes and the drawings it held. */
async function replace(editor: Editor, asked: Asked<never>, block: Block, text: string): Promise<void> {
  const [paragraph] = block.elements;
  if (paragraph === undefined) return;
  const { called, objects, isBefore } = keptIn(paragraph);
  const written = await editor.write(asked, text, block, "before", called);
  const used = new Set(written.flatMap((element) => [...descendants(element, "w:r")]));
  const lost = [...called].filter(([, mark]) => !used.has(mark));
  const left = [...objects, ...lost.map(([, mark]) => mark)];
  if (left.length > 0) {
    const beside = isBefore ? written[0] : written.at(-1);
    const holder = beside?.name === "w:p" ? beside : x("w:p");
    if (holder !== beside) written.splice(isBefore ? 0 : written.length, 0, holder);
    if (isBefore) putFirst(holder, ...left);
    else holder.children.push(...left);
  }
  editor.exchange(block, written);
  editor.reword(block, (_, { notes }) => notes.push(...lost.map(([id]) => id)));
}

async function setParagraph(editor: Editor, asked: Asked<never>, block: Block, text: string): Promise<void> {
  const { document } = editor;
  const [paragraph] = block.elements;
  if (paragraph === undefined) return;
  const style = document.styles.nameFor(paragraph);
  const [, state = "", point = ""] = /^\s*(?:[-*]\s+)?\[([ x])\]\s+([\s\S]*)$/iu.exec(text) ?? [];
  const box = boxIn(paragraph);
  if (box && state) tick(box, state !== " ");
  const said = box && state ? point : bareWords(editor, block, paragraph, text);
  const words = /quote$/iu.test(style) ? said.replaceAll(/^>[ \t]?/gmu, "") : said;
  const level = document.styles.levelOf(paragraph);
  const isNumbered = level !== null || TYPED.test(textOf(paragraph));
  const { text: title, label } = readHeading({ text: words });
  const isNamed = level !== null && label !== "";
  const hasName = [...descendants(paragraph, "w:bookmarkStart")].some(
    ({ attributes }) => attributes["w:name"] === bookmarkOf(label),
  );
  const runs = /\bcode$|preformatted/iu.test(style)
    ? [{ text: FENCED.exec(words)?.[2] ?? words, literal: true }]
    : oneParagraph(isNamed ? title : words, isNumbered);
  if (runs === null || (isNamed && level > 0 && !hasName)) {
    await replace(editor, asked, block, runs ? `${"#".repeat(level ?? 1)} ${words}` : text);
    return;
  }
  const rewrite = box ? rewritePoint : captionTail(paragraph) === null ? rewriteParagraph : rewriteCaption;
  editor.reword(block, (words, lost) => rewrite(paragraph, runs, words, lost));
}

/** Rewrites a callout: its kind and its title stay when the new text gives none. */
async function setCallout(editor: Editor, asked: Asked<never>, block: Block, text: string): Promise<void> {
  const { document } = editor;
  const [table] = block.elements;
  const [cell] = table ? rowsOf(table).flatMap(cellsOf) : [];
  if (!table || !cell) return;
  const known = new Reader(document).describe(block) as string;
  const said = text.replaceAll(/^>[ \t]?/gmu, "").trim();
  if (!known.startsWith("[!") && !said.startsWith("[!")) {
    const lines = said.replace(/^\[box\]\s*/iu, "").split("\n");
    editor.reword(block, (words, lost) => rewriteLines(cell, lines, words, lost));
    return;
  }
  const [title = ""] = known.split("\n");
  const whole = said.startsWith("[!") ? said : `${title}\n${said}`;
  editor.exchange(block, await editor.write(asked, whole.replaceAll(/^/gmu, "> "), block, "before"));
}

/** The caption beside a figure or a table: above it as ours are, or below. */
function captionNear(editor: Editor, block: Block): Block | undefined {
  const at = (number: number): Block | undefined => editor.blocks[number - 1];
  const isFigure = (other: Block | undefined): boolean =>
    other?.kind === "table" || Boolean(other?.elements[0] && holdsFigure(other.elements[0]));
  const { number } = block;
  if (editor.isCaption(at(number - 1)) && !isFigure(at(number - 2))) return at(number - 1);
  return editor.isCaption(at(number + 1)) && !isFigure(at(number + 2)) ? at(number + 1) : undefined;
}
const holdsFigure = (paragraph: XmlElement): boolean =>
  [...runsIn(paragraph)].some(
    ({ run }) => isObject(run) && !childElements(run).some((e) => e.name === "w:br"),
  );

/** Another chart or picture in the place of one, as wide as it was; its caption says what the new one shows. */
async function setFigure(
  editor: Editor,
  asked: Asked<never>,
  block: Block,
  markdown: string,
  hasCaption: boolean,
): Promise<void> {
  const { document } = editor;
  const [paragraph] = block.elements;
  const old = paragraph && [...runsIn(paragraph)].find(({ run }) => isObject(run))?.run;
  const [extent] = old ? descendants(old, "wp:extent") : [];
  const width = Number(extent?.attributes["cx"] ?? 0) / 36_000;
  const tags = width > 0 ? `{width=${width.toFixed(3)}mm}` : "";
  // The tags of a chart are on the line above its values.
  const [first = "", ...values] = markdown.split("\n");
  const written = await editor.write(asked, [first + tags, ...values].join("\n"), block, "before");
  const holder = written.find((element) => element.name === "w:p" && holdsFigure(element));
  const fresh = holder && childElements(holder, "w:r").find(isObject);
  if (!old || !fresh) {
    editor.exchange(block, written);
    return;
  }
  Object.assign(old, fresh);
  const caption = written.find((element) => captionTail(element) !== null);
  const known = captionNear(editor, block)?.elements[0];
  if (caption && !known && hasCaption)
    editor.put([caption], block, written.indexOf(caption) < written.indexOf(holder) ? "before" : "after");
  if (!caption || !known || captionTail(known) === null) return;
  const words = { ...caption, children: caption.children.slice(captionTail(caption) ?? 0) };
  const runs = new Reader(document)
    .runs(words)
    .map((run, i) => (i === 0 ? { ...run, text: run.text.replace(/^[\s\u00a0–—-]+/u, "") } : run));
  if (runs.some((run) => run.text.trim())) rewriteCaption(known, runs, editor.words);
}

/** The chart a block shows, by its part. */
function chartPartIn({ document, file }: Editor, block: Block): string | undefined {
  const [holder] = block.elements.flatMap((element) => [...descendants(element, "c:chart")]);
  return file.related(document.main, holder?.attributes["r:id"]);
}

const set = operation({
  names: ["rewrite", "set_text", "set_paragraph", "update", "edit", "modifier", "change", "replace_block"],
  fields: {
    block: NUMBER,
    text: TEXT.slice(1),
    rows: ["lignes", "cells", "data"],
    chart: ["graph", "graphique", "figure"],
    image: ["picture", "photo", "path"],
  },
  signs: ["text", "rows", "chart", "image"],
  run: async (editor, asked) => {
    const block = editor.block(asked.required("block", EXAMPLES.set), asked);
    const done = `block ${block.number} rewritten`;
    const { language } = editor;
    const text = textIn(asked, "text");
    const [, shown, caption = "", shownPath] = FIGURE.exec(text) ?? [];
    const values = asked.fields["chart"];
    if (isChartData(values)) {
      const { file, notes } = editor;
      const part = chartPartIn(editor, block);
      const line = captionWords(captionNear(editor, block)?.elements[0]);
      const { title, unit } = saidBeside(line, language);
      const known: Fields = part ? { ...chartIn(file, part), unit } : {};
      const read = readChartData(values, language, notes, `block ${block.number}: chart`, known);
      const said = read.unit && part ? unitSaid(file, part, read.unit, line, language) : "same";
      const isSilent = said === "none" && !editor.document.isOurs;
      // The look of a chart stays when only its values are given, in the unit it says.
      const isFilled = part && !read.isTyped && !read.title && (said === "same" || isSilent);
      if (isFilled && (await fillChart(file, part, read.chart))) {
        if (isSilent)
          notes.warn(`block ${block.number}: nothing beside the chart says its unit, '${read.unit}'`);
        return `block ${block.number}: values of the chart changed`;
      }
      const head = `${plainText(known["type"]) || "bar"} ${title.replaceAll(/[{}]/gu, "")}`;
      await setFigure(editor, asked, block, `\`\`\`chart ${head}\n${plainText(values)}\n\`\`\``, false);
      return `block ${block.number}: chart replaced`;
    }
    const id = asked.has("chart") ? chartId(values) : shown;
    const path = asked.text("image") || shownPath;
    if (block.kind === "contents")
      throw asked.refuse(`block ${block.number} is the table of contents: it follows the headings`, {
        fix: "change the headings, or delete it",
      });
    if (id ?? path) {
      await setFigure(editor, asked, block, id ? `!${id}` : `![${caption}](${path ?? ""})`, caption !== "");
      return `block ${block.number}: ${id ? "chart" : "picture"} replaced`;
    }
    if (block.kind === "table") {
      const rows = asked.fields["rows"] ?? (/^\s*\|/u.test(text) ? text : undefined);
      const [table] = block.elements;
      if (isEmpty(rows) || !table)
        throw asked.refuse(`block ${block.number} is a table`, {
          fix: "give 'rows', all its rows with the header first, or change a cell with set_cell",
          example: {
            op: "set",
            block: block.number,
            rows: [
              ["City", "Sales"],
              ["Lyon", "12 k€"],
            ],
          },
        });
      rewriteTable(editor, table, readGrid(rows, language, asked.where, editor.notes));
      return done;
    }
    if (!asked.has("text") && asked.fields["text"] !== "") asked.required("text", EXAMPLES.set);
    await (block.kind === "callout" ? setCallout : setParagraph)(editor, asked, block, text);
    return done;
  },
});

const insert = operation({
  names: ["insert_paragraph", "insert_after", "insert_before", "inserer", "add_paragraph", "insert_content"],
  fields: {
    content: TEXT.filter((name) => name !== "content"),
    after: ["after_block", "after_p", "apres", "position", "at", "where"],
    before: ["before_block", "before_p", "avant"],
    at_end_of: ["end_of", "in_section", "section", "under"],
  },
  signs: ["after", "before", "at_end_of"],
  run: async (editor, asked) => {
    const content = plainText(asked.required("content", EXAMPLES.insert));
    const { block, side } = editor.anchor(asked);
    const written = await editor.write(asked, content, block, side);
    editor.put(written, block, side);
    return `${written.length} block(s) added ${block ? `${side} block ${block.number}` : ""}`.trim();
  },
});

const append = operation({
  ...insert,
  names: ["add", "add_content", "ajouter", "append_content"],
  signs: ["content", "markdown"],
});

const remove = operation({
  names: [
    "remove",
    "delete_paragraph",
    "delete_paragraphs",
    "delete_block",
    "delete_table",
    "supprimer",
    "del",
  ],
  fields: { block: NUMBER, to: ["end", "until", "jusqu_a", "to_p"], keep_caption: [] },
  run: (editor, asked) => {
    const blocks = new Set(blocksIn(editor, asked));
    // A caption goes with what it names.
    const captions = flag(asked.fields["keep_caption"])
      ? []
      : [...blocks]
          .filter(({ kind, elements: [element] }) => kind === "table" || (element && holdsFigure(element)))
          .flatMap((block) => captionNear(editor, block) ?? [])
          .filter((caption) => !blocks.has(caption));
    const all = [...blocks, ...captions].sort((a, b) => a.number - b.number);
    for (const block of all) editor.remove(block);
    const more = captions.length > 0 ? `, ${captions.length} caption(s) with them` : "";
    return `block(s) ${all.map(({ number }) => number).join(", ")} deleted${more}`;
  },
});

export const blockOperations = { set, insert, append, delete: remove };
