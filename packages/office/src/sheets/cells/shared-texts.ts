// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/cells/shared-texts.ts — the texts the cells of a workbook share, each stored once: read when one is asked for, new ones added after them. */
import {
  hasIllegal,
  childElements,
  escapeText,
  parseXml,
  removeChildren,
  textOf,
  unescapeText,
  xmlText,
} from "../../ooxml/xml";
import type { Change } from "../../text/replace";
import { TEXT_MOST } from "../formulas/address";

const PLAIN = /^<si>\s*<t(?:\s[^>]*)?>([^<]*)<\/t>\s*<\/si>$/u;

/** Texts read to tell the language of a workbook. */
export const SAMPLE_MOST = 300;

export class SharedTexts {
  private readonly source: string;
  /** Where each text is in the part: its start, then its end. */
  private readonly places: number[] = [];
  private readonly read: (string | undefined)[] = [];
  private readonly added = new Map<string, number>();
  /** Those of several formats, as they are written. */
  private readonly rich = new Map<number, string>();
  /** Texts longer than a cell holds, cut. */
  cut = 0;
  /** Those with signs a file cannot hold, which are left out. */
  cleaned = 0;

  constructor(source: string) {
    // Prefixes and comments are rare here: the general reader takes them away.
    this.source = /<\w+:sst\b|<!--|<!\[/u.test(source) ? xmlText(parseXml(source)) : source;
    const { places } = this;
    for (let at = this.source.indexOf("<si"); at >= 0; at = this.source.indexOf("<si", at)) {
      const open = this.source.indexOf(">", at) + 1;
      const end = this.source.charCodeAt(open - 2) === 47 ? open : this.source.indexOf("</si>", open) + 5;
      places.push(at, end);
      at = end;
    }
  }

  private get known(): number {
    return this.places.length / 2;
  }

  get isChanged(): boolean {
    return this.added.size > 0;
  }

  text(index: number): string {
    return (this.read[index] ??= this.textAt(index));
  }

  private textAt(index: number): string {
    const [from, to] = [this.places[2 * index], this.places[2 * index + 1]];
    if (from === undefined || to === undefined) return "";
    const item = this.source.slice(from, to);
    const plain = PLAIN.exec(item);
    if (plain) return unescapeText(plain[1] ?? "");
    // Runs of several formats; what tells how to pronounce them is left out.
    return childElements(parseXml(item))
      .flatMap((e) => (e.name === "r" ? childElements(e, "t") : e.name === "t" ? [e] : []))
      .map(textOf)
      .join("");
  }

  /** Changes a text of several formats, each kept: where the new one is, and what it says; null for a plain one. */
  rewrite(index: number, change: Change): { count: number; place: number; text: string } | null {
    const written =
      this.rich.get(index) ?? this.source.slice(this.places[2 * index], this.places[2 * index + 1]);
    if (index >= this.known ? !this.rich.has(index) : !written.includes("<r>")) return null;
    const item = parseXml(written);
    const elements = childElements(item, "r").flatMap((run) => childElements(run, "t"));
    const pieces = elements.map((element) => ({ text: textOf(element) }));
    const count = change(pieces);
    const text = pieces.map((piece) => piece.text).join("");
    if (count === 0) return { count, place: index, text };
    for (const [i, element] of elements.entries()) {
      element.children = [pieces[i]?.text ?? ""];
      element.attributes["xml:space"] = "preserve";
    }
    removeChildren(item, ({ name }) => name === "rPh" || name === "phoneticPr");
    const place = this.place(xmlText(item));
    this.rich.set(place, xmlText(item));
    this.read[place] = text;
    return { count, place, text };
  }

  /** The first texts, enough to tell the language. */
  sample(): string[] {
    return Array.from({ length: Math.min(SAMPLE_MOST, this.known) }, (_, i) => this.text(i));
  }

  /** Place of a text, added when no cell written here has it yet. */
  place(given: string): number {
    // Half of a character at the cut would spoil the file.
    const text = given.length > TEXT_MOST ? given.slice(0, TEXT_MOST).replace(/\p{Cs}$/u, "") : given;
    if (text !== given) this.cut += 1;
    if (hasIllegal(text)) this.cleaned += 1;
    const place = this.added.get(text);
    if (place !== undefined) return place;
    const next = this.known + this.added.size;
    this.added.set(text, next);
    this.read[next] = text;
    return next;
  }

  /** The part with the texts added. */
  bytes(): Uint8Array {
    const items = Array.from(
      this.added,
      ([t, place]) =>
        this.rich.get(place) ??
        `<si><t${/^\s|\s$|\n/u.test(t) ? ' xml:space="preserve"' : ""}>${escapeText(t)}</t></si>`,
    ).join("");
    const close = this.source.lastIndexOf("</sst>");
    // The counts are optional, and would be wrong.
    const text =
      close < 0
        ? this.source.replace(/<sst\b([^>]*?)\s*\/>/u, (_, head: string) => `<sst${head}>${items}</sst>`)
        : `${this.source.slice(0, close)}${items}${this.source.slice(close)}`;
    const open = text.indexOf("<sst");
    const end = text.indexOf(">", open);
    const head = text.slice(open, end).replace(/\s(?:uniqueCount|count)="\d*"/gu, "");
    return Buffer.from(`${text.slice(0, open)}${head}${text.slice(end)}`, "utf8");
  }
}
