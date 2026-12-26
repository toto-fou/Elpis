// SPDX-License-Identifier: MIT
/** packages/office/src/documents/design/habits.ts — how a file made elsewhere looks and writes its texts, its lists and its tables, for what is added to it to be written the same way. */
import { readColor, toLch } from "../../design/color";
import type { Hex } from "../../design/color";
import { onPaper, readTheme } from "../../design/theme";
import type { Slots, Theme } from "../../design/theme";
import { paletteOf } from "../../design/theme-part";
import { Notes } from "../../input/fields";
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, descendants, path, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { isOn, valueOf } from "./look";
import type { ListPlace, ParagraphLook } from "./look";
import type { StyleBook } from "./stylebook";

/** Blocks read to know the habits of a file: its beginning says enough of a long one. */
const READ = 600;
const PARAGRAPH = ["w:spacing", "w:ind", "w:contextualSpacing", "w:jc"];
const WORDS = ["w:rFonts", "w:b", "w:bCs", "w:i", "w:iCs", "w:color", "w:sz", "w:szCs"];

/** What a file writes in the paragraphs of one kind, beyond what their style says. */
interface Habit {
  paragraph: readonly XmlElement[];
  words: readonly XmlElement[];
}
type ListKind = "bullet" | "number";

/** The entry with the largest count; undefined when it has less than `share` of the whole. */
function most<T>(counts: ReadonlyMap<T, number>, share = 0): T | undefined {
  const all = [...counts.values()].reduce((sum, n) => sum + n, 0);
  const [best] = [...counts].sort(([, a], [, b]) => b - a);
  return best && best[1] > all * share ? best[0] : undefined;
}
const count = <T>(counts: Map<T, number>, key: T, by = 1): void =>
  void counts.set(key, (counts.get(key) ?? 0) + by);

/** Counts the values each property takes, in the paragraphs of each kind. */
class Tally {
  private readonly names: readonly string[];
  private readonly counts = new Map<string, { name: string; values: Map<string, number> }[]>();

  constructor(names: readonly string[]) {
    this.names = names;
  }

  add(kind: string, properties: XmlElement | undefined, weight = 1): void {
    const known =
      this.counts.get(kind) ?? this.names.map((name) => ({ name, values: new Map<string, number>() }));
    this.counts.set(kind, known);
    for (const { name, values } of known) {
      const own = child(properties, name);
      count(values, own ? JSON.stringify(own) : "", weight);
    }
  }

  /** The values most paragraphs have, of the first of these kinds there are some of. */
  usual(...kinds: string[]): XmlElement[] {
    const known = kinds.map((kind) => this.counts.get(kind)).find((counts) => counts !== undefined);
    return (known ?? []).flatMap(({ values }) => {
      const value = most(values, 0.5);
      return value ? [JSON.parse(value) as XmlElement] : [];
    });
  }
}

/** Characters of a line in bold that is still a title. */
const TITLE_MOST = 120;
/** What a paragraph says of its place, and not of its look. */
const PLACED = /^w:(?:sectPr|keepNext|pageBreakBefore|pPrChange|numPr|cnfStyle)$/u;

/** A paragraph all in bold, on one line: a title written by hand. */
export function isBoldLine(paragraph: XmlElement): boolean {
  const runs = childElements(paragraph, "w:r").filter((run) => textOf(run).trim());
  const isShort = runs.length > 0 && textOf(paragraph).length < TITLE_MOST;
  return isShort && runs.every((run) => isOn(child(run, "w:rPr"), "w:b"));
}

/** The properties of a paragraph another one can copy: its look, and what is named of its place. */
export function copyable(paragraph: XmlElement, ...places: string[]): XmlElement {
  const all = childElements(child(paragraph, "w:pPr"));
  return x(
    "w:pPr",
    null,
    structuredClone(all.filter((e) => !PLACED.test(e.name) || places.includes(e.name))),
  );
}

/** What most captions of a file stand under: its tables, its figures. */
function captionsBelowIn(styles: StyleBook, blocks: readonly XmlElement[]): Set<"table" | "figure"> {
  const kindOf = (block: XmlElement | undefined): "table" | "figure" | undefined => {
    if (block === undefined || block.name === "w:tbl") return block && "table";
    return descendants(block, ["w:drawing", "w:pict"]).next().done ? undefined : "figure";
  };
  const counts = { table: 0, figure: 0 };
  for (const [i, block] of blocks.entries()) {
    if (!/^caption$/iu.test(styles.nameFor(block))) continue;
    const [above, below] = [kindOf(blocks[i - 1]), kindOf(blocks[i + 1])];
    if (above && !below) counts[above] += 1;
    else if (below && !above) counts[below] -= 1;
  }
  return new Set((["table", "figure"] as const).filter((kind) => counts[kind] > 0));
}

export class Habits {
  /** The style of most texts; none is that of the document. */
  readonly body: string | undefined;
  /** Most texts start with a tab, for their first line to stand apart. */
  readonly isTabbed: boolean;
  /** The look of the titles of a file that has none of the styles of a heading: lines in bold. */
  readonly title: Habit | undefined;
  /** The style of most tables, among those that have a look. */
  readonly table: string | undefined;
  /** What the file names under it, and not above. */
  readonly captionsBelow: ReadonlySet<"table" | "figure">;
  private readonly styles: StyleBook;
  private readonly lists = new Map<string, { style: string | undefined; list: number }>();
  private readonly paragraphs = new Tally(PARAGRAPH);
  private readonly words = new Tally(WORDS);
  private readonly known = new Map<string, Habit>();
  /** The levels of heading the file has. */
  private readonly levels = new Set<number>();

  constructor(styles: StyleBook, blocks: readonly XmlElement[]) {
    this.styles = styles;
    const bodies = new Map<string, number>();
    const tables = new Map<string, number>();
    const titles = new Map<string, number>();
    const starts = new Map<string, number>();
    for (const element of blocks.slice(0, READ)) {
      if (element.name === "w:tbl") {
        const style = valueOf(element, "w:tblPr", "w:tblStyle");
        if (style && styles.isDesigned(style)) count(tables, style);
        continue;
      }
      const { length } = textOf(element);
      if (length === 0) continue;
      const style = valueOf(element, "w:pPr", "w:pStyle");
      const list = styles.listOf(element);
      const { kind, sign } = this.kindOf(style, list);
      if (list && (sign === "bullet" || sign === "decimal")) {
        const name = `${sign === "bullet" ? "bullet" : "number"}${list.level}`;
        if (!this.lists.has(name)) this.lists.set(name, { style, list: list.id });
      }
      this.paragraphs.add(kind, child(element, "w:pPr"));
      for (const run of childElements(element, "w:r"))
        this.words.add(kind, child(run, "w:rPr"), textOf(run).length);
      const level = styles.levelOf(element);
      if (level) this.levels.add(level);
      if (list || level !== null) continue;
      if (isBoldLine(element)) {
        const words = childElements(child(childElements(element, "w:r").at(-1), "w:rPr"));
        count(titles, JSON.stringify([copyable(element).children, words]));
      }
      if (length < 60 || /^toc |caption|title/iu.test(styles.nameOf(style))) continue;
      count(bodies, style ?? "", length);
      const first = childElements(child(element, "w:r")).find((e) => e.name !== "w:rPr");
      count(starts, first?.name ?? "");
    }
    this.captionsBelow = captionsBelowIn(styles, blocks.slice(0, READ));
    this.body = most(bodies) || undefined;
    this.table = most(tables);
    this.isTabbed = most(starts, 0.5) === "w:tab";
    const title = this.levels.size === 0 ? most(titles, 0.4) : undefined;
    if (title === undefined || (titles.get(title) ?? 0) < 2) return;
    const [paragraph, words] = JSON.parse(title) as [XmlElement[], XmlElement[]];
    // It stays with the text under it.
    const kept = [...paragraph.filter((e) => e.name === "w:pStyle"), x("w:keepNext")];
    this.title = { paragraph: [...kept, ...paragraph.filter((e) => e.name !== "w:pStyle")], words };
  }

  /** What the paragraphs that are counted together have in common: their style, then their sign and their level in a list. */
  private kindOf(style: string | undefined, place: ListPlace | null): { kind: string; sign: string | null } {
    const sign = place ? this.styles.numbering.signOf(place.id, place.level) : null;
    return { kind: `${style ?? ""}|${sign ? `${sign}${place?.level}` : ""}`, sign };
  }

  /** The look of a heading: one deeper than those of the file, and larger, is written as the last of them, in italic. */
  heading(level: number): { look: ParagraphLook; italic?: true } {
    const look = { style: this.styles.id(`Heading${level}`) };
    const above = Math.max(0, ...[...this.levels].filter((known) => known < level));
    if (this.levels.has(level) || above === 0) return { look };
    const style = this.styles.id(`Heading${above}`);
    if (this.sizeOf(look.style) < this.sizeOf(style)) return { look };
    return { look: { style, outline: level - 1 }, italic: true };
  }

  /** Size of the words of a style, in points, as the file writes them. */
  private sizeOf(style: string): number {
    const { styles } = this;
    return (
      sizeIn(x("w:rPr", null, this.of({ style }).words)) ??
      styles.find(style, (s) => sizeIn(child(s, "w:rPr"))) ??
      sizeIn(styles.defaults) ??
      10
    );
  }

  /** What the file writes itself in the paragraphs that have a look. */
  of({ style, numbering }: ParagraphLook): Habit {
    const { kind, sign } = this.kindOf(style, numbering ?? this.styles.listIn(style));
    const known = this.known.get(kind);
    if (known) return known;
    // The points of a list are texts like the others, unless the file has some that say otherwise.
    const others = sign ? [`${style ?? ""}|${sign}0`, `${this.body ?? ""}|`] : [];
    const words = this.words.usual(kind, ...others);
    // The sign of a point is written as the mark of its paragraph.
    const mark = sign && words.length > 0 ? [x("w:rPr", null, words)] : [];
    const habit = { paragraph: [...this.paragraphs.usual(kind), ...mark], words };
    this.known.set(kind, habit);
    return habit;
  }

  /** The list the file makes for points of this kind, and the style it gives them. */
  list(kind: ListKind, level: number): { style: string | undefined; list: number } | undefined {
    return this.lists.get(`${kind}${level}`) ?? this.lists.get(`${kind}0`);
  }
}

const sizeIn = (properties: XmlElement | undefined): number | undefined => {
  const half = Number(valueOf(properties, "w:sz"));
  return half > 0 ? half / 2 : undefined;
};
const fontIn = (properties: XmlElement | undefined): string | undefined =>
  child(properties, "w:rFonts")?.attributes["w:ascii"];
const isColored = (hex: Hex | null): hex is Hex => hex !== null && toLch(hex)[1] > 0.04;

/** The colour most of what is coloured in a document has. */
function mainColor(root: XmlElement): Hex | undefined {
  const used = new Map<Hex, number>();
  for (const [name, attribute] of [
    ["w:shd", "w:fill"],
    ["w:color", "w:val"],
  ] as const)
    for (const { attributes } of descendants(root, name)) {
      const hex = readColor(attributes[attribute] ?? "");
      if (isColored(hex)) count(used, hex);
    }
  return most(used);
}

/** The theme of a file, in the colour of its titles and the font of its texts, and the size of these. */
export function readLook(
  file: OfficePackage,
  main: string,
  styles: StyleBook,
  habits: Habits,
): { theme: Theme; size: number } {
  const part = file.first(main, "theme");
  const base = paletteOf(part ? file.xml(part) : x("a:theme"));
  const wordsIn = (name: string): XmlElement | undefined => child(styles.named(name), "w:rPr");
  const { defaults } = styles;
  const [normal, first] = [wordsIn("normal"), wordsIn("heading 1")];
  const direct = x("w:rPr", null, habits.of({ style: habits.body }).words);
  const slotOf = (color: XmlElement): Hex | null => {
    const slot = color.attributes["w:themeColor"] ?? "";
    return slot in base.slots ? base.slots[slot as keyof Slots] : readColor(color.attributes["w:val"] ?? "");
  };
  const titles = ["heading 1", "heading 2", "title", "heading 3"]
    .map((name) => child(wordsIn(name), "w:color"))
    .map((color) => (color ? slotOf(color) : null))
    .find(isColored);
  const accent =
    titles ?? mainColor(file.xml(main)) ?? (styles.named("heading 1") ? ("404040" as Hex) : undefined);
  const body = fontIn(direct) ?? fontIn(normal) ?? fontIn(defaults) ?? (base.bodyFont || "Calibri");
  const palette = {
    ...base,
    bodyFont: body,
    headingFont: fontIn(first) ?? (normal ? body : base.headingFont || body),
    ...(accent ? { accent } : {}),
  };
  return {
    theme: onPaper(readTheme("", new Notes(), palette)),
    size:
      sizeIn(direct) ??
      sizeIn(path(styles.styleOf(habits.body), "w:rPr")) ??
      sizeIn(normal) ??
      sizeIn(defaults) ??
      10,
  };
}
