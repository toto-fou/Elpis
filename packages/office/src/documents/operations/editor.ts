// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/editor.ts — what every change to a document relies on: its blocks under the numbers of before the call, the place of what is added, the texts of all its parts. */
import type { Context } from "../../input/context";
import { OfficeError } from "../../input/error";
import { fold, plainText, wholeNumber } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { operationOn } from "../../input/operations";
import type { Asked } from "../../input/operations";
import type { OfficePackage } from "../../ooxml/package";
import { childElements, copied, descendants, ensure, isElement, path, put, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { rewriteShown } from "../../sheets/content/embedded-chart";
import { wordsOf } from "../../text/inline";
import type { Language } from "../../text/language";
import { readBlocks } from "../../text/markdown";
import type { Rewritable } from "../../text/operations";
import type { Change } from "../../text/replace";
import { writeBlocks } from "../content/blocks";
import type { Points } from "../content/lists";
import type { Pictures } from "../content/pictures";
import { planOf, refreshContents } from "../content/contents";
import { fieldsIn, fieldState, openFields, renumber } from "../content/fields";
import type { FieldState } from "../content/fields";
import { linkedWords, namesIn } from "../content/items";
import { isBox, isEntry, numberedBlocks } from "../content/numbered";
import type { Block } from "../content/numbered";
import { Reader } from "../content/reading";
import { closeRanges } from "../content/ranges";
import { settleChanges, trackBlocks } from "../content/revisions";
import { rewriteTexts, settling } from "../content/replacing";
import type { Lost } from "../content/rewriting";
import type { Words } from "../content/text";
import { copyable, isBoldLine } from "../design/habits";
import { ListCount } from "../design/numbering";
import { held } from "../document";
import type { WordFile } from "../document";
import { GONE, tidy } from "./tidying";
import { emptyLine, PARAGRAPH_ORDER, propertiesOf, putFirst, sectionIn, valueOf } from "../design/look";

type Side = "before" | "after";
/** What has a place of its own, kept until all is done: a block, or a row of a table. */
export type Part = Pick<Block, "elements" | "outer">;

export class Editor implements Rewritable {
  readonly document: WordFile;
  readonly file: OfficePackage;
  readonly language: Language;
  readonly notes: Notes;
  readonly context: Context;
  /** The blocks as the call numbers them, whatever was added or removed since. */
  readonly blocks: readonly Block[];
  /** Something was taken away: what it was named by has to go too. */
  private hasRemoved = false;
  private readonly gone = new Set<Part>();
  /** The pictures that the texts of the call name. */
  readonly pictures: Pictures = new Map();
  /** The text to tell the changes from: they are tracked once all is done. */
  before: XmlElement | undefined;
  /** What stood around the text before the call, when its changes are tracked, and the charts and diagrams it showed. */
  private around: string | undefined;
  private shown: readonly string[] = [];
  /** That text is the one of another file. */
  isForeign = false;
  /** The changes that wait are accepted, or rejected, once all is done. */
  settles: boolean | undefined;
  /** The headings and the fields of before the call: what depends on them follows only what changed. */
  private readonly plan: string;
  private readonly fields: FieldState;
  /** The number each point or heading of a list showed. */
  readonly labels = new Map<Block, string>();
  /** What holds the blocks that changed. */
  private readonly changed = new Set<XmlElement>();
  private readonly added = new Set<XmlElement>();
  /** What was last put after an element: the next one goes after it. */
  private readonly tails = new Map<XmlElement, XmlElement>();
  /** The end of the document waits for what comes on a new page. */
  private isBroken = false;
  /** The names that references may lead to, and the fields left open, before the call. */
  private readonly names: ReadonlySet<string>;
  private readonly open: number;
  private headings: { block: Block; level: number; text: string }[] | undefined;

  constructor(document: WordFile, language: Language, notes: Notes, context: Context) {
    this.document = document;
    this.file = document.file;
    this.language = language;
    this.notes = notes;
    this.context = context;
    document.edit();
    this.blocks = numberedBlocks(document);
    this.plan = planOf(document);
    this.fields = fieldState(document);
    this.names = new Set(namesIn(document));
    this.open = openFields(document.body);
    const count = new ListCount(document.styles.numbering);
    for (const block of this.blocks) {
      const [element] = block.elements;
      const own = block.kind === "paragraph" && element ? document.styles.listOf(element) : null;
      if (own) this.labels.set(block, count.next(own.id, own.level));
    }
  }

  /** How words are written in what is there already: what they lead to has to be there too. */
  get words(): Words {
    const { document, language, notes } = this;
    const names = { has: (name: string): boolean => namesIn(document).includes(name) };
    const links = { notes: new Map<string, never>(), called: new Set<string>(), names };
    return { ...linkedWords(document, language, notes, links), pictures: this.pictures };
  }

  /** When the call is made, as a file says it. */
  get date(): string {
    return `${this.context.now.toISOString().slice(0, 19)}Z`;
  }

  /** Whether a part was taken away by an earlier operation. */
  isGone(part: Part): boolean {
    return this.gone.has(part);
  }

  /** A block by its number, or by the words of a heading. */
  block(given: unknown, asked: Asked<never>): Block {
    const block = this.placeOf(given, asked);
    if (!this.gone.has(block)) return block;
    throw asked.refuse(`block ${block.number} was deleted by an earlier operation`, {
      code: "bad_index",
      fix: "all the numbers of a call are those of before it",
    });
  }

  /** A block, even one that was taken away: its place is still known. */
  private placeOf(given: unknown, asked: Asked<never>): Block {
    const number = wholeNumber(given);
    const isHeading = number === null || (number > this.blocks.length && this.headingOf(String(number)));
    const block = isHeading ? this.heading(plainText(given), asked).block : this.blocks[number - 1];
    if (block) return block;
    throw asked.refuse(`block ${number} does not exist`, {
      code: "bad_index",
      fix: `blocks are numbered 1 to ${this.blocks.length}, as docx_read gives them`,
    });
  }

  /** A heading by its words; a short line in bold is one too, under all the others. */
  private heading(text: string, asked: Asked<never>): { block: Block; level: number } {
    const found = this.headingOf(text);
    if (found) return found;
    throw asked.refuse(`no heading says '${text}'`, {
      code: "bad_anchor",
      fix: "give a block number of docx_read, the words of a heading, 'start' or 'end'",
    });
  }

  private headingOf(text: string): { block: Block; level: number } | undefined {
    const { styles } = this.document;
    const reader = new Reader(this.document);
    this.headings ??= this.blocks.flatMap((block) => {
      const [element] = block.elements;
      if (block.kind !== "paragraph" || !element) return [];
      const level = styles.levelOf(element) ?? (isBoldLine(element) ? 10 : null);
      return level === null ? [] : [{ block, level, text: fold(wordsOf(reader.runs(element))) }];
    });
    const wanted = fold(text.replace(/^#+\s*/u, ""));
    return (
      this.headings.find((h) => h.text === wanted) ??
      (wanted ? this.headings.find((h) => h.text.includes(wanted)) : undefined)
    );
  }

  /** The last block under a heading, before the next one of its level. */
  private endOf(text: string, asked: Asked<never>): Block {
    const { block, level } = this.heading(text, asked);
    const next = this.headings?.find((h) => h.block.number > block.number && h.level <= level);
    return this.blocks.slice(block.number, next ? next.block.number - 1 : undefined).at(-1) ?? block;
  }

  /** Where an operation says to put something: beside a block, or at an end of the document. */
  anchor(asked: Asked<"before" | "after" | "at_end_of">): { block: Block | undefined; side: Side } {
    const { blocks } = this;
    const { fields } = asked;
    if (asked.has("at_end_of")) return { block: this.endOf(asked.text("at_end_of"), asked), side: "after" };
    for (const side of ["before", "after"] as const) {
      if (!asked.has(side)) continue;
      const word = fold(fields[side]);
      if (["start", "debut", "beginning", "first", "0"].includes(word))
        return { block: blocks[0], side: "before" };
      if (["end", "fin", "last"].includes(word)) break;
      return { block: this.placeOf(fields[side], asked), side };
    }
    // What is added at the end goes after a control that ends the document, not in it.
    const [last, { body }] = [blocks.at(-1), this.document];
    const control = childElements(body, "w:sdt").at(-1);
    if (last === undefined || last.outer.parent === body || !control) return { block: last, side: "after" };
    return { block: { ...last, outer: { parent: body, elements: [control] } }, side: "after" };
  }

  /** The properties of the section a block is in: they are in the last paragraph of it, or at the end of the document. */
  private sectionOf(block: Block | undefined, side: Side): XmlElement {
    const { document } = this;
    const all = [...held(document.body, "w:p", "w:tbl", GONE)].map(({ element }) => element);
    const [first] = block?.elements ?? [];
    // What follows the end of a section is in the next one.
    const isNext = side === "after" && sectionIn(first) !== undefined;
    const from = first ? Math.max(0, all.indexOf(first)) + (isNext ? 1 : 0) : all.length;
    return sectionIn(all.slice(from).find(sectionIn)) ?? document.section;
  }

  /** The list what is put beside a block can go on with: that of its points, or of those next to it. */
  private listAt(block: Block | undefined, side: Side, isInside: boolean): Points | undefined {
    const { styles } = this.document;
    const at = (block?.number ?? 0) - 1;
    const pointOf = (one: Block | undefined): (Points & { level: number }) | undefined => {
      const [paragraph] = one?.elements ?? [];
      const own = paragraph?.name === "w:p" ? styles.listOf(paragraph) : null;
      const sign = own && styles.numbering.signOf(own.id, own.level);
      if (!paragraph || !own || !sign || styles.levelOf(paragraph) !== null) return undefined;
      const style = valueOf(paragraph, "w:pPr", "w:pStyle");
      const like = this.document.isOurs ? undefined : copyable(paragraph, "w:numPr");
      const kind = sign === "bullet" ? "bullet" : "number";
      return { kind, ...own, look: { style, numbering: own, like } };
    };
    const near = pointOf(block) ?? pointOf(this.blocks[side === "after" ? at + 1 : at - 1]);
    if (!near || isInside || near.level === 0) return near;
    // What is not written inside a point is one of the first level.
    const points = this.blocks.slice(0, at + 1).map(pointOf);
    return points.findLast((point) => point?.level === 0 && point.id === near.id);
  }

  /** Writes a text in Markdown as the blocks of a place, in the way of the document. */
  async write(
    asked: Asked<never>,
    content: string,
    block: Block | undefined,
    side: Side,
    called?: ReadonlyMap<string, XmlElement>,
  ): Promise<XmlElement[]> {
    const { document, language, notes, context } = this;
    const isFollowed = block !== undefined && (side === "before" || block !== this.blocks.at(-1));
    const place = {
      section: this.sectionOf(block, side),
      isFollowed,
      isNewPage: !isFollowed && this.isBroken,
      isAfter: block !== undefined && (side === "after" || block !== this.blocks[0]),
      list: this.listAt(block, side, /^(?: {2,}|\t)\S/u.test(content)),
      called,
    };
    const blocks = readBlocks(content);
    if (!isFollowed) this.isBroken = blocks.length > 1 && blocks.at(-1)?.type === "newpage";
    const written = await writeBlocks(blocks, { document, language, notes, context }, place);
    if (written.length > 0) return written;
    throw asked.refuse("this text gives nothing to write", { fix: "write some words, or use 'delete'" });
  }

  /** Puts elements beside a block; what goes after the same one twice stays in the order it was asked. */
  put(written: readonly XmlElement[], block: Part | undefined, side: Side): void {
    const { body, section } = this.document;
    const { parent, elements } = block?.outer ?? { parent: body, elements: [section] };
    const last = side === "after" && block ? elements.at(-1) : undefined;
    const anchor = last ? (this.tails.get(last) ?? last) : elements[0];
    const at = anchor ? parent.children.indexOf(anchor) : 0;
    parent.children.splice(at + (last ? 1 : 0), 0, ...written);
    for (const element of written) this.added.add(element);
    this.changed.add(parent);
    const tail = written.at(-1);
    if (last && tail) this.tails.set(last, tail);
    if (last && tail && anchor && this.document.isOurs) this.passSpace(anchor, tail);
  }

  /** The space under a list goes to its new last point. */
  private passSpace(from: XmlElement, to: XmlElement): void {
    const { styles } = this.document;
    const [own, other] = [from, to].map((e) => (e.name === "w:p" ? styles.listOf(e)?.id : undefined));
    const space = path(from, "w:pPr", "w:spacing");
    const after = space?.attributes["w:after"];
    if (!own || own !== other || !space || after === undefined) return;
    delete space.attributes["w:after"];
    ensure(propertiesOf(to), "w:spacing", PARAGRAPH_ORDER).attributes["w:after"] = after;
  }

  /** Puts elements in the place of a block; the end of a section it holds goes to the last of what is left before it. */
  private swap(block: Part, elements: XmlElement[]): void {
    const { parent, elements: olds } = block.outer;
    const { children } = parent;
    const [first, last] = [olds[0], olds.at(-1)];
    const at = first ? children.indexOf(first) : children.length;
    // How the document writes is learnt before it changes.
    void this.document.theme;
    children.splice(at, olds.length, ...elements);
    const [tail, end] = [last && this.tails.get(last), elements.at(-1)];
    if (tail && end) this.tails.set(end, tail);
    const section = block.elements.map(sectionIn).find(Boolean);
    const kept = children.slice(0, at + elements.length).filter(isElement);
    const before = kept.findLast((e) => e.name !== GONE);
    if (section && before && !sectionIn(before)) {
      const holder = before.name === "w:p" ? before : emptyLine(1);
      if (holder !== before) children.splice(at + elements.length, 0, holder);
      put(propertiesOf(holder), section, PARAGRAPH_ORDER);
    }
    block.elements = elements;
    block.outer = { parent, elements };
    this.changed.add(parent);
    this.hasRemoved = true;
  }

  /** Takes a block away; its place stays known until the end. */
  remove(block: Part): void {
    this.swap(block, [x(GONE)]);
    this.gone.add(block);
  }

  /** Puts others in the place of a block, under its number; what led to it leads to the first of them. */
  exchange(block: Block, written: XmlElement[]): void {
    const [old] = block.elements;
    const [first] = written;
    if (!old || !first) return;
    if (old.name === "w:p" && first.name === "w:p") {
      const names = childElements(old).filter(({ name }) => /^w:bookmark(?:Start|End)$/u.test(name));
      const starts = names.filter(({ name }) => name === "w:bookmarkStart");
      putFirst(first, ...starts);
      first.children.push(...names.filter((e) => !starts.includes(e)));
    }
    this.swap(block, written);
    for (const element of written) this.added.add(element);
    const isTable = written.length === 1 && first.name === "w:tbl";
    block.kind = isTable ? (isBox(first) ? "callout" : "table") : "paragraph";
  }

  /** Brings up to date what depends on the blocks, once all is done. */
  finish(author: string): void {
    const { document, changed, settles, before, date, isForeign } = this;
    for (const parent of changed) tidy(parent, this.added, document.styles);
    if (settles !== undefined) this.settle(settles);
    if (this.hasRemoved) closeRanges(document);
    if (openFields(document.body) > this.open)
      throw new OfficeError(
        "a field that goes over several paragraphs would be cut: a bibliography, an index…",
        {
          code: "invalid_op",
          fix: "change or delete all its paragraphs in one operation, or leave it to Word",
        },
      );
    renumber(document, this.fields);
    this.warnOfLost();
    // One that was just added is still empty.
    const isNew = [...this.added].some(({ name }) => name === "w:sdt");
    if (isNew || planOf(document) !== this.plan) refreshContents(document);
    if (!before) return;
    if (this.around !== undefined && this.around !== this.aroundText())
      this.notes.warn("changes in headers, footers, notes, charts and diagrams are made, but not tracked");
    const taken = [...descendants(document.body)].map(({ attributes }) => Number(attributes["w:id"] ?? 0));
    let id = taken.reduce((most, one) => (one > most && one < 2 ** 30 ? one : most), 0);
    const sections = new Set([...descendants(document.body, "w:sectPr")].map((e) => JSON.stringify(e)));
    const lost = new Set<string>();
    trackBlocks(before, document.body, { author, date, isForeign, sections, lost, next: () => (id += 1) });
    if (lost.size > 0)
      this.notes.warn(
        `the ${[...lost].join(", ")} of the old text are in the other file only: rejecting a change gives back its words without them`,
      );
  }

  /** Tells of the references that lead to what was taken away. */
  private warnOfLost(): void {
    if (!this.hasRemoved) return;
    const names = new Set(namesIn(this.document));
    const lost = fieldsIn(this.document.body).filter(({ instruction }) => {
      const [kind = "", target = ""] = instruction.trim().split(/\s+/u);
      return (
        /^(?:PAGE)?REF$/iu.test(kind) &&
        this.names.has(target) &&
        !names.has(target) &&
        !target.startsWith("_Toc")
      );
    });
    const shown = [...new Set(lost.map(({ texts }) => `'${texts.map(textOf).join("")}'`))].join(", ");
    if (lost.length > 0)
      this.notes.warn(`the text still says ${shown}, which led to what was deleted: reword it`);
  }

  /** Accepts or rejects the changes that wait, in the text and around it. */
  private settle(isAccepted: boolean): void {
    for (const part of this.parts) settleChanges(this.file.edit(part), isAccepted);
    if (this.before) settleChanges(this.before, isAccepted);
    this.hasRemoved = true;
  }

  /** The parts that hold texts: the document, then what stands around it. */
  get parts(): string[] {
    const { file, document } = this;
    const around = file
      .relations(document.main)
      .filter(({ kind }) => /^(?:header|footer|footnotes|endnotes)$/u.test(kind));
    return [...new Set([document.main, ...around.map(({ target }) => target)])];
  }

  /** What the parts around the text say. */
  private aroundText(): string {
    return JSON.stringify([...this.parts.slice(1), ...this.shown].map((part) => this.file.xml(part)));
  }

  /** Tracks what the call changes, from the text there is now. */
  track(): void {
    const { file, parts } = this;
    this.before = copied(this.document.body);
    this.shown = parts
      .flatMap((part) => file.relations(part))
      .flatMap(({ kind, target }) =>
        /^(?:chart|diagramData)$/u.test(kind) && file.has(target) ? [target] : [],
      );
    this.around = this.aroundText();
  }

  /** The blocks from one to another, without those taken away already. */
  between(from: Block, to: Block): Block[] {
    const [first, last] = [from.number, to.number].sort((a, b) => a - b);
    return this.blocks.slice((first ?? 1) - 1, last).filter((block) => !this.gone.has(block));
  }

  /** Rewrites words of a block, and says what the new ones left without a place. */
  reword(block: Block, rewrite: (words: Words, lost: Lost) => void): void {
    const lost: Lost = { notes: [], things: new Set() };
    const { body } = this.document;
    // Only a control around the block, or inside it, can change with it.
    const { parent, elements } = block.outer;
    settling(parent === body ? x("block", null, elements) : body, () => {
      rewrite(this.words, lost);
    });
    const { notes, things } = lost;
    const marks = notes.map((id) => `[^${id}]`).join(", ");
    if (things.size > 0)
      this.notes.warn(`block ${block.number}: ${[...things].join(", ")} did not stay in the new text`);
    if (marks)
      this.notes.warn(
        `block ${block.number}: ${marks} is kept at the end of the text: write the mark where it goes`,
      );
  }

  /** Whether a block is the caption of what stands beside it. */
  isCaption(block: Block | undefined): boolean {
    const [element] = block?.elements ?? [];
    if (!block || !element || this.gone.has(block)) return false;
    return /^caption$/iu.test(this.document.styles.nameFor(element));
  }

  async rewrite(change: Change): Promise<number> {
    const { document, file } = this;
    const { main } = document;
    let count = 0;
    for (const part of this.parts) {
      // The lines of a table of contents follow the headings.
      const changed = rewriteTexts(file.xml(part), change, (p) => part === main && isEntry(document, p));
      if (changed > 0) file.edit(part);
      count += changed + (await rewriteShown(file, part, change));
    }
    return count;
  }
}

/** An operation on this format, held to the fields it names. */
export const operation = operationOn<Editor>();
