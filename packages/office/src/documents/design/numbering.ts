// SPDX-License-Identifier: MIT
/** packages/office/src/documents/design/numbering.ts — the lists of a file: what their points start with, ours when it has none, and the numbers Word writes before its paragraphs. */
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, isElement, path, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { textProperties, twips, valueOf } from "./look";
import { partOf } from "./parts";
import { LIST_STEP } from "./styles";
import type { Setting } from "./styles";

const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

const at = (parent: XmlElement | undefined, name: string, level: number): XmlElement | undefined =>
  childElements(parent, name).find((e) => e.attributes["w:ilvl"] === String(level));

export class Numbering {
  private readonly file: OfficePackage;
  private readonly main: string;
  private readonly setting: () => Setting;
  /** Our definitions, once they are in the file. */
  private readonly ours = new Map<string, number>();
  /** The lists and what they follow, by number, until one is added. */
  private known: Readonly<Record<"lists" | "definitions", Map<string, XmlElement>>> | undefined;

  constructor(file: OfficePackage, main: string, setting: () => Setting) {
    this.file = file;
    this.main = main;
    this.setting = setting;
  }

  /** Adds an element to the part, before the first that has one of these names. */
  private insert(element: XmlElement, ...before: string[]): void {
    this.known = undefined;
    const { children } = this.file.edit(partOf(this.file, this.main, "numbering", () => x("w:numbering")));
    const next = children.findIndex((node) => isElement(node) && before.includes(node.name));
    children.splice(next < 0 ? children.length : next, 0, element);
  }

  private get all(): NonNullable<Numbering["known"]> {
    if (this.known) return this.known;
    const part = this.file.first(this.main, "numbering");
    const root = part ? this.file.xml(part) : undefined;
    const index = (name: string, key: string): Map<string, XmlElement> =>
      new Map(childElements(root, name).map((e) => [e.attributes[key] ?? "", e]));
    return (this.known = {
      lists: index("w:num", "w:numId"),
      definitions: index("w:abstractNum", "w:abstractNumId"),
    });
  }

  /** The definition a list follows; one may only name the style that has it. */
  definitionOf(list: number): XmlElement | undefined {
    const { lists, definitions } = this.all;
    const found = definitions.get(valueOf(lists.get(String(list)), "w:abstractNumId") ?? "");
    const style = valueOf(found, "w:numStyleLink");
    const named = (d: XmlElement): boolean => valueOf(d, "w:styleLink") === style;
    return style === undefined ? found : ([...definitions.values()].find(named) ?? found);
  }

  /** What a list changes in its definition at a level. */
  private changeOf(list: number, level: number): XmlElement | undefined {
    return at(this.all.lists.get(String(list)), "w:lvlOverride", level);
  }

  levelOf(list: number, level: number): XmlElement | undefined {
    return child(this.changeOf(list, level), "w:lvl") ?? at(this.definitionOf(list), "w:lvl", level);
  }

  /** The number a list starts again at, when it does not go on from the one before it. */
  startOf(list: number, level: number): number | undefined {
    const start = valueOf(this.changeOf(list, level), "w:startOverride");
    return start === undefined ? undefined : Number(start);
  }

  /** What the paragraphs of a list start with at a level: "bullet", "decimal", "lowerLetter"…; null for nothing. */
  signOf(list: number, level: number): string | null {
    const line = this.levelOf(list, level);
    const format = valueOf(line, "w:numFmt");
    return format === undefined || format === "none" || !valueOf(line, "w:lvlText") ? null : format;
  }

  /** Where the text of a list starts at a level, in points. */
  leftOf(list: number, level: number): number {
    const { attributes = {} } = path(this.levelOf(list, level), "w:pPr", "w:ind") ?? {};
    return Number(attributes["w:left"] ?? attributes["w:start"] ?? 0) / 20;
  }

  private newDefinition(): number {
    return Math.max(0, ...[...this.all.definitions.keys()].map(Number)) + 1;
  }

  private add(definition: string, from?: number): number {
    const id = Math.max(0, ...[...this.all.lists.keys()].map(Number)) + 1;
    const start = from === undefined ? null : x("w:startOverride", { "w:val": from });
    const list = x("w:num", { "w:numId": id }, [
      x("w:abstractNumId", { "w:val": definition }),
      start ? x("w:lvlOverride", { "w:ilvl": 0 }, start) : null,
    ]);
    this.insert(list, "w:numIdMacAtCleanup");
    return id;
  }

  /** The list of our bullets, or of our numbers; `styles` are those of its first levels. */
  own(kind: "bullet" | "number", styles: readonly string[] = []): number {
    const known = this.ours.get(kind);
    if (known !== undefined) return known;
    const { theme, isOurs } = this.setting();
    const font = isOurs ? "minor" : { name: theme.bodyFont };
    const id = this.newDefinition();
    const formats = ["decimal", "lowerLetter", "lowerRoman"];
    const definition = x("w:abstractNum", { "w:abstractNumId": id }, [
      x("w:multiLevelType", { "w:val": "multilevel" }),
      LEVELS.map((level) =>
        x("w:lvl", { "w:ilvl": level }, [
          x("w:start", { "w:val": 1 }),
          x("w:numFmt", { "w:val": kind === "bullet" ? "bullet" : (formats[level % 3] ?? "decimal") }),
          styles[level] ? x("w:pStyle", { "w:val": styles[level] }) : null,
          x("w:lvlText", { "w:val": kind === "bullet" ? (level % 2 === 0 ? "•" : "–") : `%${level + 1}.` }),
          x("w:lvlJc", { "w:val": "left" }),
          x(
            "w:pPr",
            null,
            x("w:ind", { "w:left": twips(LIST_STEP * (level + 1)), "w:hanging": twips(LIST_STEP) }),
          ),
          textProperties({ font, bold: kind === "number" && level === 0, color: theme.accentInk }, theme),
        ]),
      ),
    ]);
    this.insert(definition, "w:num", "w:numIdMacAtCleanup");
    const list = this.add(String(id));
    this.ours.set(kind, list);
    return list;
  }

  /** A list that looks like another and starts again at `from`: under the same definition, that one would go on from it. */
  restart(list: number, from: number): number {
    const model = this.definitionOf(list);
    if (model === undefined) return list;
    const id = this.newDefinition();
    const about = childElements(model).filter(
      ({ name }) => !/^w:(?:nsid|styleLink|numStyleLink|lvl)$/u.test(name),
    );
    const levels = LEVELS.flatMap((level) => this.levelOf(list, level) ?? []).map((level) => ({
      ...level,
      children: childElements(level).filter(({ name }) => name !== "w:pStyle"),
    }));
    const definition = x("w:abstractNum", { ...model.attributes, "w:abstractNumId": id }, [about, levels]);
    this.insert(structuredClone(definition), "w:num", "w:numIdMacAtCleanup");
    return this.add(String(id), from);
  }
}

const ROMAN = Object.entries({
  m: 1000,
  cm: 900,
  d: 500,
  cd: 400,
  c: 100,
  xc: 90,
  l: 50,
  xl: 40,
  x: 10,
  ix: 9,
  v: 5,
  iv: 4,
  i: 1,
});
function roman(value: number): string {
  let [text, left] = ["", Math.min(value, 4999)];
  for (const [sign, worth] of ROMAN) for (; left >= worth; left -= worth) text += sign;
  return text;
}
/** a to z, then aa, bb… */
const letter = (value: number): string =>
  String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.ceil(value / 26));

/** A number as a list writes it. */
function numeral(value: number, format = "decimal"): string {
  if (value < 1) return String(value);
  if (format === "decimalZero") return String(value).padStart(2, "0");
  const small = format.endsWith("Roman") ? roman(value) : format.endsWith("Letter") ? letter(value) : null;
  if (small === null) return String(value);
  return format.startsWith("upper") ? small.toUpperCase() : small;
}

/** The numbers of the paragraphs of a document, counted as Word does from the first to the last. */
export class ListCount {
  private readonly numbering: Numbering;
  private readonly counts = new Map<XmlElement, number[]>();
  private readonly seen = new Set<number>();

  constructor(numbering: Numbering) {
    this.numbering = numbering;
  }

  /** What the next paragraph of a list starts with at a level: "•", "3.", "7.3"; nothing where nothing is shown. */
  next(list: number, level: number): string {
    const { numbering } = this;
    const definition = numbering.definitionOf(list);
    if (definition === undefined) return "";
    const counts = this.counts.get(definition) ?? [];
    this.counts.set(definition, counts);
    if (!this.seen.has(list))
      for (const each of LEVELS) {
        const start = numbering.startOf(list, each);
        if (start !== undefined) counts[each] = start - 1;
      }
    this.seen.add(list);
    const from = (n: number): number => Number(valueOf(numbering.levelOf(list, n), "w:start") ?? 1);
    counts[level] = (counts[level] ?? from(level) - 1) + 1;
    counts.length = level + 1;
    const line = numbering.levelOf(list, level);
    if (valueOf(line, "w:numFmt") === "bullet") return "•";
    const isLegal = child(line, "w:isLgl") !== undefined;
    return (valueOf(line, "w:lvlText") ?? "")
      .replace(/%([1-9])/gu, (_, digit: string) => {
        const n = Number(digit) - 1;
        const format = isLegal ? "decimal" : valueOf(numbering.levelOf(list, n), "w:numFmt");
        return numeral(counts[n] ?? from(n), format);
      })
      .trim();
  }
}
