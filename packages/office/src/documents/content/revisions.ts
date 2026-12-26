// SPDX-License-Identifier: MIT
/** packages/office/src/documents/content/revisions.ts — the changes between two states of a text written as Word tracks them, word by word, and those of a file accepted or rejected. */
import {
  child,
  childElements,
  descendants,
  ensure,
  isElement,
  NAMESPACES,
  removeChildren,
  textOf,
  x,
} from "../../ooxml/xml";
import type { XmlElement, XmlNode } from "../../ooxml/xml";
import { PARAGRAPH_ORDER, propertiesOf, putFirst } from "../design/look";
import { alignment } from "../../text/alignment";

/** Who changes, when, and the next free number. */
interface Reviewer {
  readonly author: string;
  readonly date: string;
  /** The ends of sections the text still has. */
  readonly sections: ReadonlySet<string>;
  /** The text of before is that of another file: what it leads to is not here. */
  readonly isForeign?: boolean;
  /** Receives what a text that goes leads to in that file. */
  readonly lost: Set<string>;
  next(): number;
}
type Kind = "ins" | "del";

const signed = (name: string, by: Reviewer, ...children: (XmlElement | XmlElement[])[]): XmlElement =>
  x(name, { "w:id": by.next(), "w:author": by.author, "w:date": by.date }, children);

/** What leads to another part of the file. */
const LINKED = /^(?:w:drawing|w:pict|w:object|w:(?:footnote|endnote|comment)Reference)$/u;

/** What tells an element from another: neither the marks of a session nor, between two files, the numbers of what it leads to. */
const printOf = (element: XmlElement, { isForeign }: Reviewer): string =>
  JSON.stringify(element, (key, value: unknown) =>
    /^(?:w:rsid|w14:|w:id$)/u.test(key) || (isForeign && /^r:|^id$/u.test(key)) ? undefined : value,
  );

const without = (element: XmlElement | undefined, ...names: string[]): XmlElement[] =>
  childElements(element).filter(({ name }) => !names.includes(name));
const isAlike = (a: readonly XmlElement[], b: readonly XmlElement[]): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** Whether an element leads to another part, by itself or by what it holds. */
const isLinked = (element: XmlElement): boolean =>
  LINKED.test(element.name) ||
  [element, ...descendants(element)].some(({ attributes }) =>
    Object.keys(attributes).some((n) => n.startsWith("r:")),
  );

/** An element of a line as added or taken away: its runs are, whatever holds them. */
function marked(element: XmlElement, kind: Kind, by: Reviewer): XmlElement[] {
  const { name } = element;
  if (name === "w:r") {
    if (kind === "ins") return [signed("w:ins", by, element)];
    removeChildren(element, (e) => {
      if (e.name === "w:commentReference") return true;
      if (by.isForeign !== true || !isLinked(e)) return false;
      by.lost.add(e.name.endsWith("noteReference") ? "notes" : "drawings");
      return true;
    });
    if (without(element, "w:rPr").length === 0) return [];
    for (const text of descendants(element, ["w:t", "w:instrText"]))
      text.name = text.name === "w:t" ? "w:delText" : "w:delInstrText";
    return [signed("w:del", by, element)];
  }
  if (/^m:oMath(?:Para)?$/u.test(name)) return [signed(`w:${kind}`, by, element)];
  if (name === "w:del" || name === "w:moveFrom") return [element];
  if (kind === "del" && /^w:(?:bookmark|comment|perm|proofErr)/u.test(name)) return [];
  if (!/^w:(?:hyperlink|fldSimple|sdt|sdtContent|smartTag|ins|moveTo)$/u.test(name)) return [element];
  if (kind === "del" && by.isForeign && element.attributes["r:id"]) {
    by.lost.add("links");
    delete element.attributes["r:id"];
  }
  const children = element.children.flatMap((node): XmlNode[] =>
    isElement(node) ? marked(node, kind, by) : [node],
  );
  return [{ ...element, children }];
}

/** A word in the look of its run, or anything else of a line. */
interface Piece {
  key: string;
  text?: string;
  look?: XmlElement[];
  element: XmlElement;
}

const wordRun = (text: string, look: readonly XmlElement[]): XmlElement =>
  x("w:r", null, [
    look.length > 0 ? x("w:rPr", null, look) : null,
    x("w:t", /^\s|\s$|\s\s/u.test(text) ? { "xml:space": "preserve" } : null, text),
  ]);

function piecesOf(paragraph: XmlElement, by: Reviewer): Piece[] {
  return without(paragraph, "w:pPr").flatMap((element): Piece[] => {
    const inside = without(element, "w:rPr");
    if (element.name !== "w:r" || inside.length === 0 || !inside.every(({ name }) => name === "w:t"))
      return [{ key: printOf(element, by), element }];
    const look = childElements(child(element, "w:rPr"));
    const words =
      inside
        .map(textOf)
        .join("")
        .match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) ?? [];
    return words.map((text) => ({ key: text, text, look, element: wordRun(text, look) }));
  });
}

/** One line from two: what stays, what goes, what comes; words of one state and one look are one run. */
function mergeLines(before: XmlElement, after: XmlElement, by: Reviewer): XmlElement[] {
  const [olds, news] = [piecesOf(before, by), piecesOf(after, by)];
  const steps = alignment(olds, news, (a, b) => a.key === b.key);
  const said = steps.filter(([a, b]) => a?.text?.trim() && b).length;
  const most = Math.max(...[olds, news].map((all) => all.filter(({ text }) => text?.trim()).length));
  // Two sentences with little in common are read one after the other.
  const isOther = most > 4 && said / most < 0.25;
  // What goes is written before what comes in its place.
  const ordered: typeof steps = [];
  const comes: typeof steps = [];
  for (const [i, [a, b]] of steps.entries()) {
    const isBetween =
      a?.text?.trim() === "" && [steps[i - 1], steps[i + 1]].every((s) => s && !(s[0] && s[1]));
    if (a && b && !isBetween && !(isOther && a.text !== undefined)) ordered.push(...comes.splice(0), [a, b]);
    else {
      if (a) ordered.push([a, undefined]);
      if (b) comes.push([undefined, b]);
    }
  }
  ordered.push(...comes);
  const written: XmlElement[] = [];
  let group: { state: Kind | "same"; text: string; look: XmlElement[]; old: XmlElement[] } | undefined;
  const close = (): void => {
    if (!group) return;
    const { state, text, look, old } = group;
    const run = wordRun(text, look);
    if (state !== "same") written.push(...marked(run, state, by));
    else {
      const [now, before] = [look, old].map((all) => all.filter(({ name }) => name !== "w:rPrChange"));
      if (now && before && now.length === look.length && !isAlike(now, before))
        propertiesOf(run, "w:rPr").children.push(signed("w:rPrChange", by, x("w:rPr", null, before)));
      written.push(run);
    }
    group = undefined;
  };
  for (const [a, b] of ordered) {
    const state = a && b ? "same" : a ? "del" : "ins";
    const piece = b ?? a;
    if (!piece) continue;
    const { text, look = [] } = piece;
    if (text === undefined) {
      close();
      written.push(...(state === "same" ? [piece.element] : marked(piece.element, state, by)));
      continue;
    }
    const old = a?.look ?? look;
    if (group?.state === state && isAlike(group.look, look) && isAlike(group.old, old)) group.text += text;
    else {
      close();
      group = { state, text, look, old };
    }
  }
  close();
  return written;
}

/** Says of a whole paragraph, its mark included, that it was added or taken away. */
function markParagraph(paragraph: XmlElement, kind: Kind, by: Reviewer): XmlElement {
  const about = propertiesOf(paragraph);
  const words = ensure(about, "w:rPr", PARAGRAPH_ORDER);
  removeChildren(words, ({ name }) => name === "w:ins" || name === "w:del");
  words.children.unshift(signed(`w:${kind}`, by));
  // The end of a section goes with its paragraph, unless another has taken it.
  if (kind === "del")
    removeChildren(
      about,
      (e) => e.name === "w:sectPr" && (by.isForeign === true || by.sections.has(JSON.stringify(e))),
    );
  paragraph.children = [about, ...without(paragraph, "w:pPr").flatMap((e) => marked(e, kind, by))];
  return paragraph;
}

function markRow(row: XmlElement, kind: Kind, by: Reviewer): XmlElement {
  propertiesOf(row, "w:trPr").children.push(signed(`w:${kind}`, by));
  for (const cell of childElements(row, "w:tc")) markBlocks(cell, kind, by);
  return row;
}

function markBlocks(holder: XmlElement, kind: Kind, by: Reviewer): void {
  holder.children = holder.children.map((node) => (isElement(node) ? markBlock(node, kind, by) : node));
}

function markBlock(block: XmlElement, kind: Kind, by: Reviewer): XmlElement {
  if (block.name === "w:p") return markParagraph(block, kind, by);
  if (block.name === "w:tr") return markRow(block, kind, by);
  const content =
    block.name === "w:sdt" ? child(block, "w:sdtContent") : block.name === "w:tbl" ? block : undefined;
  if (content) markBlocks(content, kind, by);
  return block;
}

type Said = ReadonlyMap<XmlElement, ReadonlySet<string>>;
const wordsIn = (element: XmlElement): Set<string> =>
  new Set(
    (element.name === "w:p" ? [element] : [...descendants(element, "w:p")])
      .map(textOf)
      .join(" ")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu),
  );
/** How much two blocks say the same, from 0 to 1. */
function likeness(a: XmlElement, b: XmlElement, said: Said): number {
  const [one, other] = [said.get(a), said.get(b)];
  if (a.name !== b.name || !one || !other) return 0;
  let shared = 0;
  for (const word of one) if (other.has(word)) shared += 1;
  return one.size + other.size === 0 ? 1 : (2 * shared) / (one.size + other.size);
}

/** A paragraph, a table or a row changed, from what it was. */
function mergePair(before: XmlElement, after: XmlElement, by: Reviewer): XmlElement {
  if (after.name === "w:p") {
    const about = child(after, "w:pPr");
    const apart = ["w:rPr", "w:sectPr", "w:pPrChange"];
    const [old, now] = [without(child(before, "w:pPr"), ...apart), without(about, ...apart)];
    const children = mergeLines(before, after, by);
    const own = about ?? x("w:pPr");
    if (!isAlike(old, now) && !child(own, "w:pPrChange"))
      own.children.push(signed("w:pPrChange", by, x("w:pPr", null, old)));
    return { ...after, children: [...(own.children.length > 0 ? [own] : []), ...children] };
  }
  if (after.name === "w:sdt") {
    const [old, now] = [child(before, "w:sdtContent"), child(after, "w:sdtContent")];
    // A table of contents is made again from the headings.
    if (old && now && !child(child(after, "w:sdtPr"), "w:docPartObj")) trackBlocks(old, now, by);
    return after;
  }
  if (after.name === "w:tbl") {
    trackBlocks(before, after, by);
    return after;
  }
  const olds = childElements(before, "w:tc");
  for (const [i, cell] of childElements(after, "w:tc").entries()) {
    const old = olds[i];
    if (old) trackBlocks(old, cell, by);
  }
  return after;
}

/** Pairs of blocks whose words are compared at most. */
const LIKE_MOST = 250_000;

/** Blocks, or rows, from two states: the same ones as they are, those alike changed, the others added or taken away. */
function merged(
  olds: readonly XmlElement[],
  news: readonly XmlElement[],
  by: Reviewer,
  mark: (element: XmlElement, kind: Kind) => XmlElement,
  isCell = false,
): XmlElement[] {
  const prints = new Map([...olds, ...news].map((element) => [element, printOf(element, by)]));
  const steps = alignment(olds, news, (a, b) => prints.get(a) === prints.get(b));
  const written: XmlElement[] = [];
  let [gone, come]: [XmlElement[], XmlElement[]] = [[], []];
  const flush = (): void => {
    const said = new Map([...gone, ...come].map((element) => [element, wordsIn(element)]));
    const isPair = (a: XmlElement, b: XmlElement): boolean =>
      likeness(a, b, said) >= 0.4 ||
      (a.name === b.name && (a.name === "w:tr" || isCell) && gone.length === come.length);
    const isRow = [...gone, ...come].every(({ name }) => name === "w:tr");
    for (const [a, b] of alignment(gone, come, isPair, LIKE_MOST)) {
      const canMerge =
        a && b && (!isRow || childElements(a, "w:tc").length === childElements(b, "w:tc").length);
      if (a && b && canMerge) written.push(mergePair(a, b, by));
      else written.push(...(a ? [mark(a, "del")] : []), ...(b ? [mark(b, "ins")] : []));
    }
    [gone, come] = [[], []];
  };
  for (const [a, b] of steps)
    if (a && b) {
      flush();
      written.push(b);
    } else if (a) gone.push(a);
    else if (b) come.push(b);
  flush();
  return written;
}

const isBlock = ({ name }: XmlElement): boolean => /^w:(?:p|tbl|sdt|tr)$/u.test(name);

/** Writes in `after` what changed since `before`; what is not a block stays as it is now, and `before` is used up. */
export function trackBlocks(before: XmlElement, after: XmlElement, by: Reviewer): void {
  const last = childElements(after).at(-1);
  const end = last?.name === "w:sectPr" ? [last] : [];
  const olds = childElements(before).filter(isBlock);
  const news = childElements(after).filter((e) => !end.includes(e));
  const start = news.filter(({ name }) => /^w:(?:tcPr|tblPr|tblGrid)$/u.test(name));
  const body = news.filter((e) => !start.includes(e));
  after.children = [
    ...start,
    ...merged(olds, body, by, (element, kind) => markBlock(element, kind, by), after.name === "w:tc"),
    ...end,
  ];
}

/** What a change of a look does not say. */
const UNSAID = /^w:(?:rPr|sectPr|headerReference|footerReference)$/u;

/** Settles the changes that wait in a part: kept as they are, or undone. */
export function settleChanges(root: XmlElement, isAccepted: boolean): void {
  const [ins, del] = [/^w:(?:ins|moveTo|cellIns)$/u, /^w:(?:del|moveFrom|cellDel)$/u];
  const [kept, dropped] = isAccepted ? [ins, del] : [del, ins];
  const isDropped = (element: XmlElement): boolean => {
    const about = child(element, `${element.name}Pr`);
    return childElements(element.name === "w:p" ? child(about, "w:rPr") : about).some(({ name }) =>
      dropped.test(name),
    );
  };
  const visit = (parent: XmlElement): void => {
    const carried: XmlElement[] = [];
    parent.children = parent.children.flatMap((node): XmlNode[] => {
      if (!isElement(node)) return [node];
      const { name } = node;
      if (/^w:move(?:From|To)Range|^w:cellMerge$|Change$/u.test(name) || dropped.test(name)) return [];
      if (kept.test(name)) {
        visit(node);
        return node.children;
      }
      if (/^w:t[rc]$/u.test(name) && isDropped(node)) return [];
      const change = isAccepted ? undefined : child(node, `${name}Change`);
      if (change) {
        const unsaid = childElements(node).filter((e) => UNSAID.test(e.name));
        const isSection = name === "w:sectPr";
        const old = childElements(childElements(change)[0]);
        node.children = isSection ? [...unsaid, ...old] : [...old, ...unsaid];
      }
      const isFilled = childElements(child(node, "w:sdtContent")).length > 0;
      const isGone = name === "w:p" && isDropped(node);
      visit(node);
      if (name === "w:tr" && [...descendants(node, "w:tc")].length === 0) return [];
      // A table all the rows of which went goes too, and a control with nothing left in it.
      if (name === "w:tbl" && [...descendants(node, "w:tr")].length === 0) return [];
      if (isFilled && childElements(child(node, "w:sdtContent")).length === 0) return [];
      // Without its mark, what is left of a paragraph goes with the next one.
      if (isGone) carried.push(...without(node, "w:pPr"));
      else if (name === "w:p") putFirst(node, ...carried.splice(0));
      return isGone ? [] : [node];
    });
    if (carried.length > 0)
      childElements(parent, "w:p")
        .at(-1)
        ?.children.push(...carried);
    if (parent.name === "w:tc" && childElements(parent, "w:p").length === 0) parent.children.push(x("w:p"));
  };
  visit(root);
  for (const text of descendants(root, ["w:delText", "w:delInstrText"]))
    text.name = text.name === "w:delText" ? "w:t" : "w:instrText";
}

/** Takes out of a text of another file what this one has no name for: the marks of a more recent program. */
export function dropUnknown(text: XmlElement, root: XmlElement): void {
  const prefixesIn = ({ attributes }: XmlElement): string[] =>
    Object.keys(attributes).flatMap((name) => (name.startsWith("xmlns:") ? [name.slice(6)] : []));
  const visit = (element: XmlElement, around: ReadonlySet<string>): boolean => {
    // Word refuses what it does not know in its own elements, declared or not; a drawing may hold some.
    const own = element.name.startsWith("w:") ? [] : prefixesIn(element);
    const known = own.length > 0 ? new Set([...around, ...own]) : around;
    const isKnown = (name: string): boolean => {
      const [prefix = "", inner] = name.split(":");
      return inner === undefined || known.has(prefix === "xmlns" ? inner : prefix);
    };
    if (!isKnown(element.name)) return false;
    for (const name of Object.keys(element.attributes)) if (!isKnown(name)) delete element.attributes[name];
    removeChildren(element, (inside) => !visit(inside, known));
    return true;
  };
  visit(text, new Set(["xml", ...Object.keys(NAMESPACES), ...prefixesIn(root)]));
}
