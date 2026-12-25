// SPDX-License-Identifier: MIT
/** packages/office/src/documents/design/stylebook.ts — the styles of a file: found by the names Word gives them, and ours added when the file has none for the part to play. */
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, descendants, path, put, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { valueOf } from "./look";
import type { ListPlace } from "./look";
import { Numbering } from "./numbering";
import { partOf } from "./parts";
import { definitions, LIST_LEVELS, listStyle, plainTable, styleElement } from "./styles";
import type { Definition, Setting } from "./styles";

/** The styles of a file. */
export class StyleBook {
  readonly numbering: Numbering;
  private readonly file: OfficePackage;
  private readonly part: string;
  private readonly setting: () => Setting;
  private known: Readonly<Record<string, Definition>> | undefined;
  private readonly byId = new Map<string, XmlElement>();
  private readonly byName = new Map<string, string>();

  /** `setting` is asked for when a style is added: what is only read has no need of it. */
  constructor(file: OfficePackage, main: string, setting: () => Setting) {
    this.file = file;
    this.setting = setting;
    this.numbering = new Numbering(file, main, setting);
    this.part = partOf(file, main, "styles", () => x("w:styles"));
    for (const style of childElements(file.xml(this.part), "w:style")) this.index(style);
  }

  private index(style: XmlElement): void {
    const id = style.attributes["w:styleId"] ?? "";
    this.byId.set(id, style);
    this.byName.set((valueOf(style, "w:name") ?? id).toLowerCase(), id);
  }

  private get design(): Readonly<Record<string, Definition>> {
    return (this.known ??= definitions(this.setting()));
  }

  /** The style Word knows by a name, in lower case. */
  named(name: string): XmlElement | undefined {
    return this.styleOf(this.byName.get(name));
  }
  styleOf(id: string | undefined): XmlElement | undefined {
    return id === undefined ? undefined : this.byId.get(id);
  }
  /** All the styles of the file. */
  all(): XmlElement[] {
    return [...this.byId.values()];
  }
  /** What every text of the file starts from. */
  get defaults(): XmlElement | undefined {
    return path(this.file.xml(this.part), "w:docDefaults", "w:rPrDefault", "w:rPr");
  }

  /** Puts all our styles in a new file, used or not: they are there to be picked from the menus. */
  addAll(): void {
    for (const role of Object.keys(this.design)) this.id(role);
  }

  /** The identifier, in this file, of the style that plays a part of our design; it is added when missing. */
  id(role: string): string {
    const definition = this.design[role];
    if (definition === undefined) return role;
    const known = this.byName.get(definition.name.toLowerCase());
    if (known !== undefined) return known;
    let id = role;
    while (this.byId.has(id)) id += "1";
    this.byName.set(definition.name.toLowerCase(), id);
    this.byId.set(id, x("w:style"));
    const { theme, size, isOurs } = this.setting();
    const numbering = this.numberingOf(role);
    const paragraph = numbering ? { ...definition.paragraph, numbering } : definition.paragraph;
    // Another file may write the font and the size of its texts in their words, and not in its styles.
    const isWritten = !isOurs && definition.type === undefined;
    const text = isWritten ? { font: { name: theme.bodyFont }, size, ...definition.text } : definition.text;
    const idOf = (other: string): string => (other === "TableNormal" ? this.tableNormal() : this.id(other));
    this.add(styleElement(id, { ...definition, paragraph, text }, theme, idOf));
    return id;
  }

  private add(style: XmlElement): void {
    this.file.edit(this.part).children.push(style);
    this.index(style);
  }

  /** The place in our lists of what has one of their styles. */
  private numberingOf(role: string): ListPlace | undefined {
    for (const kind of ["Bullet", "Number"] as const) {
      const roles = LIST_LEVELS.map((level) => listStyle(kind, level));
      if (!roles.includes(role)) continue;
      const styles = roles.map((each) => this.id(each));
      return {
        id: this.numbering.own(kind === "Bullet" ? "bullet" : "number", styles),
        level: roles.indexOf(role),
      };
    }
    return undefined;
  }

  private tableNormal(): string {
    const known = this.byName.get("normal table");
    if (known !== undefined) return known;
    if (!this.byId.has("TableNormal")) this.add(plainTable());
    return "TableNormal";
  }

  nameOf(id: string | undefined): string {
    return valueOf(this.styleOf(id), "w:name") ?? "";
  }
  /** The name of the style of a paragraph; "" when it has none. */
  nameFor(paragraph: XmlElement): string {
    return this.nameOf(valueOf(paragraph, "w:pPr", "w:pStyle"));
  }

  /** What a style or one of those it builds on says, the nearest first. */
  find<T>(id: string | undefined, read: (style: XmlElement) => T | undefined): T | undefined {
    const seen = new Set<XmlElement>();
    let style = this.styleOf(id);
    while (style && !seen.has(style)) {
      const found = read(style);
      if (found !== undefined) return found;
      seen.add(style);
      style = this.styleOf(valueOf(style, "w:basedOn"));
    }
    return undefined;
  }

  /** Level of a paragraph in the outline: 1 to 9 for a heading, 0 for the title of the document, null for a text. */
  levelOf(paragraph: XmlElement): number | null {
    const properties = child(paragraph, "w:pPr");
    const id = valueOf(properties, "w:pStyle");
    const name = this.nameOf(id).toLowerCase();
    if (name === "title") return 0;
    const direct = valueOf(properties, "w:outlineLvl");
    const [, named] = /^heading ([1-9])$/u.exec(name) ?? [];
    if (named && direct === undefined) return Number(named);
    const own = direct ?? this.find(id, (style) => valueOf(style, "w:pPr", "w:outlineLvl"));
    const level = own === undefined ? 9 : Number(own);
    return level < 9 ? level + 1 : null;
  }

  /** The list a style puts its paragraphs in, and their level; what a paragraph says itself, its `own`, wins. */
  listIn(style: string | undefined, own?: XmlElement): ListPlace | null {
    const styled = this.find(style, (s) => path(s, "w:pPr", "w:numPr"));
    const id = Number(valueOf(own, "w:numId") ?? valueOf(styled, "w:numId") ?? 0);
    const level = Number(valueOf(own, "w:ilvl") ?? valueOf(styled, "w:ilvl") ?? 0);
    return id > 0 ? { id, level } : null;
  }

  /** The list a paragraph belongs to, by itself or by its style. */
  listOf(paragraph: XmlElement): ListPlace | null {
    const properties = child(paragraph, "w:pPr");
    return this.listIn(valueOf(properties, "w:pStyle"), child(properties, "w:numPr"));
  }

  /** Where the lines of a paragraph stand, by itself or by its style. */
  alignOf(paragraph: XmlElement): string | undefined {
    const properties = child(paragraph, "w:pPr");
    const styled = (style: XmlElement): string | undefined => valueOf(style, "w:pPr", "w:jc");
    return valueOf(properties, "w:jc") ?? this.find(valueOf(properties, "w:pStyle"), styled);
  }

  /** The look a style gives its first or last row: a table that has one needs no other. */
  isDesigned(table: string): boolean {
    return this.find(table, (style) => [...descendants(style, "w:shd")][0]) !== undefined;
  }

  /** The language of the texts, changed in one place. */
  speak(language: string): void {
    const defaults = path(this.file.edit(this.part), "w:docDefaults", "w:rPrDefault", "w:rPr");
    if (defaults) put(defaults, x("w:lang", { "w:val": language }), ["w:lang", "w:eastAsianLayout"]);
  }
}
