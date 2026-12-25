// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/cells/row-text.ts — the rows of a sheet as the file writes them: found without being read, read cell by cell when needed, written back. */
import {
  child,
  damaged,
  elementText,
  escapeText,
  parseXml,
  textOf,
  unescapeText,
  xmlText,
} from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { areaText, cellName, columnName, columnNumber, readArea } from "../formulas/address";
import { Formula } from "../formulas/formula";
import { CellError } from "../formulas/values";
import type { Content, Scalar } from "../formulas/values";
import type { SharedTexts } from "./shared-texts";

/** A cell as the file has it. */
export interface StoredCell {
  style: number;
  /** "" for a number, else "s", "str", "b", "e", "inlineStr" or "d". */
  type: string;
  text: string | null;
  formula: Formula | null;
  /** The element itself, when it holds more than this: a data table, an attribute of a newer version. */
  whole: XmlElement | null;
}
export type StoredCells = (StoredCell | undefined)[];

/** Where a row is in the text of its sheet. */
export interface RowPlace {
  row: number;
  from: number;
  to: number;
  /** Its cells, without its own tags. */
  first: number;
  last: number;
  hasFormula: boolean;
  /** Last column that holds something; 0 when none does. */
  columns: number;
}

/** What a formula holds, by turns: a text, a quoted sheet, names of columns, whole rows, a cell whose row follows. */
const PARTS =
  /"[^"]*"|'[^']*'|\[[^\]]*\]|\$?\d+:\$?\d+|(?<![\w.\\$\u0080-\uffff])(\$?[A-Za-z]{1,3})(\d+)(?![\w.(!\u0080-\uffff])/g;
/** A data table: only Excel computes it. */
export const LEFT_TO_EXCEL = new Formula("=#");
const HEAD = /([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;
const attributesOf = (head: string): Map<string, string> =>
  new Map(Array.from(head.matchAll(HEAD), (m) => [m[1] ?? "", m[2] ?? m[3] ?? ""]));

const names: string[] = [];
const nameOf = (column: number): string => (names[column] ??= columnName(column));

/** Type and text of a value; no text when a result is not known. */
export function encoded(
  value: Scalar | undefined,
  texts: SharedTexts,
  isResult: boolean,
): [type: string, text: string | null] {
  if (typeof value === "number") return ["", String(value)];
  if (typeof value === "string") return isResult ? ["str", value] : ["s", String(texts.place(value))];
  if (typeof value === "boolean") return ["b", value ? "1" : "0"];
  return value instanceof CellError ? ["e", value.code] : ["", null];
}

/** A cell to store. */
export function storedCell(texts: SharedTexts, content: Content, style: number): StoredCell {
  const formula = content instanceof Formula ? content : null;
  const [type, text] = encoded(formula ? undefined : (content as Scalar), texts, formula !== null);
  return { style, type, text, formula, whole: null };
}

/** A cell as the file has it; `result` is what its formula gives, when known. */
export function cellText(
  row: number,
  column: number,
  style: number,
  type: string,
  text: string | null,
  formula: Formula | null,
): string {
  const mark = formula?.array?.mark ?? "";
  const head = `<c r="${nameOf(column)}${row}"${style ? ` s="${style}"` : ""}${type ? ` t="${type}"` : ""}${mark ? ` cm="${mark}"` : ""}`;
  if (formula === null && text === null) return `${head}/>`;
  // Only texts and formulas may hold what XML reserves.
  const value = text === null ? "" : `<v>${type === "str" || type === "d" ? escapeText(text) : text}</v>`;
  return `${head}>${formula ? formulaText(row, column, formula) : ""}${value}</c>`;
}

/** A formula as its cell has it; one that works cell by cell names the cells it fills. */
function formulaText(row: number, column: number, { array, stored }: Formula): string {
  if (array === null) return `<f>${stored}</f>`;
  return `<f t="array" ref="${array.area ? areaText(array.area) : cellName(row, column)}">${stored}</f>`;
}

/** A row as the file has it; `head` holds its own attributes, `cells` the text of its cells. */
export const rowText = (row: number, head: string, cells: string): string =>
  cells ? `<row r="${row}"${head}>${cells}</row>` : `<row r="${row}"${head}/>`;

export function cellsText(row: number, cells: Readonly<StoredCells>): string {
  let text = "";
  for (let column = 1; column < cells.length; column++) {
    const cell = cells[column];
    if (cell === undefined) continue;
    const { style, whole, formula } = cell;
    if (whole) {
      const own = child(whole, "f");
      // Its formula may have moved, or be shared with a cell that says it no more.
      if (own && formula && formula !== LEFT_TO_EXCEL) own.children = [formula.text.slice(1)];
      if (own?.attributes["t"] === "shared") own.attributes = {};
      const attributes = { ...whole.attributes, r: `${nameOf(column)}${row}`, s: String(style) };
      text += elementText({ ...whole, attributes });
    } else {
      const area = cell.formula?.array?.area;
      // Of the cells a formula fills, the first one holds it.
      const isFilled = area && (row !== area.top || column !== area.left);
      text += cellText(row, column, style, cell.type, cell.text, isFilled ? null : cell.formula);
    }
  }
  return text;
}

/** Rows are encoded once their text is this long. */
const ENCODED_AT = 256 * 1024;

/** The part of a sheet: its tree, with its rows in place of the empty sheetData. They are encoded as they come, a large sheet is never one text. */
export function sheetBytes(root: XmlElement, rows: Iterable<string>): Uint8Array {
  const text = xmlText(root);
  const at = text.indexOf("<sheetData/>");
  const pieces: Uint8Array[] = [];
  let waiting = `${text.slice(0, at)}<sheetData>`;
  for (const row of rows) {
    waiting += row;
    if (waiting.length < ENCODED_AT) continue;
    pieces.push(Buffer.from(waiting, "utf8"));
    waiting = "";
  }
  pieces.push(Buffer.from(`${waiting}</sheetData>${text.slice(at + 12)}`, "utf8"));
  return Buffer.concat(pieces);
}

/** Whether a text holds comments or raw sections, which only the general reader follows. */
function hasMarkup(text: string): boolean {
  for (let at = text.indexOf("!"); at >= 0; at = text.indexOf("!", at + 1))
    if (text[at - 1] === "<") return true;
  return false;
}

/** The text of a sheet in the form its rows are looked for: no prefix, no comment. */
export function plainSheet(source: string): string {
  const text = hasMarkup(source) ? xmlText(parseXml(source)) : source;
  const [, prefix] = /<(\w+):worksheet\b/u.exec(text.slice(0, 4_000)) ?? [];
  if (prefix === undefined) return text;
  return text
    .replaceAll(`<${prefix}:`, "<")
    .replaceAll(`</${prefix}:`, "</")
    .replace(`xmlns:${prefix}=`, "xmlns=");
}

/** The tree of a sheet without its rows, and where they are in its text. */
export function splitSheet(text: string): { root: XmlElement; start: number; stop: number } {
  const open = /<sheetData\b[^>]*>/u.exec(text) ?? { index: text.length, 0: "<sheetData/>" };
  const hasRows = !open[0].endsWith("/>");
  const start = Math.min(open.index + open[0].length, text.length);
  const stop = hasRows ? text.indexOf("</sheetData>", start) : start;
  const after = text.slice(hasRows ? stop + "</sheetData>".length : start);
  return { root: parseXml(`${text.slice(0, open.index)}<sheetData/>${after}`), start, stop };
}

/** Column of the reference written at a place of the text; 0 when there is none. */
function columnAt(text: string, at: number): number {
  let column = 0;
  for (let i = at, code = text.charCodeAt(i); code >= 65 && code <= 90; code = text.charCodeAt(++i))
    column = column * 26 + code - 64;
  return column;
}

/** Place of what closes an element: a file cut short is refused, never read in circles. */
function closing(text: string, mark: string, from: number): number {
  const at = text.indexOf(mark, from);
  if (at < 0) throw damaged(`${mark} missing`);
  return at;
}

/** The rows of a sheet, found in its text from one place to another. */
export function* rowPlaces(text: string, start: number, stop: number): Generator<RowPlace> {
  let row = 0;
  let from = text.indexOf("<row", start);
  let formula = text.indexOf("<f", start);
  let content = text.indexOf("</c>", start);
  while (from >= 0 && from < stop) {
    const first = closing(text, ">", from) + 1;
    const isEmpty = text.charCodeAt(first - 2) === 47;
    const last = isEmpty ? first : closing(text, "</row>", first);
    const to = isEmpty ? first : last + 6;
    const [, number] = /\sr=["'](\d+)/u.exec(text.slice(from, first)) ?? [];
    row = number === undefined ? row + 1 : Number(number);
    if (formula >= 0 && formula < first) formula = text.indexOf("<f", first);
    if (content >= 0 && content < first) content = text.indexOf("</c>", first);
    let columns = 0;
    if (content >= 0 && content < last) {
      const cell = text.lastIndexOf("<c", text.lastIndexOf("</c>", last));
      columns = text.startsWith(' r="', cell + 2) ? columnAt(text, cell + 6) : -1;
    }
    yield { row, from, to, first, last, columns, hasFormula: formula >= 0 && formula < last };
    from = text.indexOf("<row", to);
  }
}

/** Style and type of a cell, as its tag gives them. */
interface Tag {
  style: number;
  type: string;
  isPlain: boolean;
}

/** The value of a cell; some programs write an empty one for a formula they do not compute. */
const readValue = (text: string, type: string): string | null =>
  text === "" && type !== "str" ? null : text;

/** Reads the cells of the rows of one sheet. */
/** A formula a file holds, as Excel writes it: some programs leave a column bare, "[[#This Row],Cost]". */
export const formulaIn = (text: string): string =>
  `=${text.replace(/(\[\[#This Row\],)\s*([^[\],]+)\]/giu, "$1[$2]]")}`;

export class RowReader {
  private readonly text: string;
  /** What each distinct tag says: a sheet has few. */
  private readonly tags = new Map<string, Tag>();
  /** Formulas that read the same from every row, by their text, and the first of each that follows its row. */
  private readonly steady = new Map<string, Formula>();
  private readonly moving = new Map<string, { formula: Formula; row: number }>();
  private masters: Map<string, { formula: Formula; row: number; column: number }> | null = null;

  constructor(text: string) {
    this.text = text;
  }

  /** The attributes of a row, but its number and its extent. */
  head({ from, first }: RowPlace): string {
    const end = this.text.charCodeAt(first - 2) === 47 ? first - 2 : first - 1;
    return this.text.slice(from + 4, end).replace(/\s(?:r|spans)=(?:"[^"]*"|'[^']*')/gu, "");
  }

  /** The formula written in a cell: a copy of the first of its column that reads the same cells from its own row. */
  private formula(written: string, row: number, column: number): Formula {
    const steady = this.steady.get(written);
    if (steady) return steady;
    const text = formulaIn(unescapeText(written));
    let isMoving = false;
    const relative = text.replace(PARTS, (part, letters?: string, digits?: string) => {
      const isRows = letters === undefined && /^\$?\d/u.test(part);
      isMoving ||= isRows || letters !== undefined;
      return letters === undefined
        ? isRows
          ? `${part}@${row}`
          : part
        : `${letters}(${Number(digits) - row})`;
    });
    const key = `${column}${relative}`;
    const known = isMoving ? this.moving.get(key) : undefined;
    if (known) return new Formula(text, known.formula, row - known.row);
    const formula = new Formula(text);
    if (isMoving) this.moving.set(key, { formula, row });
    else this.steady.set(written, formula);
    return formula;
  }

  private tag(text: string): Tag {
    const known = this.tags.get(text);
    if (known) return known;
    const read = attributesOf(text);
    const type = read.get("t") ?? "";
    const isPlain = type !== "inlineStr" && [...read.keys()].every((k) => k === "s" || k === "t");
    const tag = { style: Number(read.get("s") ?? 0), type: type === "n" ? "" : type, isPlain };
    this.tags.set(text, tag);
    return tag;
  }

  /** A formula given by its attributes and its text; null when the whole cell must be kept. */
  private formulaOf(head: string, written: string, row: number, column: number, mark = ""): Formula | null {
    const { t = "normal", si = "", ref = "" } = head ? Object.fromEntries(attributesOf(head)) : {};
    if (t === "array") {
      const area = readArea(ref);
      const isSeveral = area && (area.top !== area.bottom || area.left !== area.right);
      return new Formula(formulaIn(unescapeText(written)), null, 0, 0, {
        area: isSeveral ? area : null,
        mark,
      });
    }
    if (t !== "normal" && t !== "shared") return null;
    if (written) return this.formula(written, row, column);
    const master = this.sharedFormulas().get(si);
    return master?.formula.copy(row - master.row, column - master.column) ?? null;
  }

  /** The formulas other cells share, by their number, each with the cell it is written for. */
  private sharedFormulas(): Map<string, { formula: Formula; row: number; column: number }> {
    if (this.masters) return this.masters;
    this.masters = new Map();
    const shared = /<c r="([A-Z]+)(\d+)"[^>]*>\s*<f ([^>]*\bt="shared"[^>]*)>([^<]+)<\/f>/gu;
    for (const [, letters = "", row, head = "", written = ""] of this.text.matchAll(shared))
      this.masters.set(attributesOf(head).get("si") ?? "", {
        formula: new Formula(formulaIn(unescapeText(written))),
        row: Number(row),
        column: columnNumber(letters),
      });
    return this.masters;
  }

  /** The cells written between two places of the text, by column. */
  cells({ row, first, last }: RowPlace): StoredCells {
    const { text } = this;
    const cells: StoredCells = [];
    let column = 0;
    for (let from = text.indexOf("<c", first); from >= 0 && from < last;) {
      const inside = closing(text, ">", from) + 1;
      const isEmpty = text.charCodeAt(inside - 2) === 47;
      let at = from + 2;
      if (text.startsWith(' r="', at)) {
        column = columnAt(text, at + 4);
        at = text.indexOf('"', at + 4) + 1;
      } else column += 1;
      const tag = this.tag(text.slice(at, inside - (isEmpty ? 2 : 1)));
      if (isEmpty && tag.isPlain) {
        cells[column] = { style: tag.style, type: "", text: null, formula: null, whole: null };
        from = text.indexOf("<c", inside);
        continue;
      }
      let next = inside;
      let formula: Formula | null = null;
      let isPlain = tag.isPlain;
      if (isPlain && text.startsWith("<f", next)) {
        const open = closing(text, ">", next);
        const isShort = text.charCodeAt(open - 1) === 47;
        const close = isShort ? open : closing(text, "</f>", open);
        const head = text.slice(next + 2, isShort ? open - 1 : open);
        formula = this.formulaOf(head, isShort ? "" : text.slice(open + 1, close), row, column);
        isPlain = formula !== null;
        next = isShort ? open + 1 : close + 4;
      }
      let value: string | null = null;
      if (isPlain && text.startsWith("<v>", next)) {
        const close = closing(text, "</v>", next);
        value = readValue(text.slice(next + 3, close), tag.type);
        next = close + 4;
      }
      if (isPlain && text.startsWith("</c>", next)) {
        // Only a text may hold escaped characters.
        const read = value !== null && tag.type === "str" ? unescapeText(value) : value;
        cells[column] = { style: tag.style, type: tag.type, text: read, formula, whole: null };
        from = text.indexOf("<c", next + 4);
        continue;
      }
      const close = isEmpty ? inside : closing(text, "</c>", inside) + 4;
      const [index, cell] = this.unusual(parseXml(text.slice(from, close)), row, column);
      column = index;
      cells[index] = cell;
      from = text.indexOf("<c", close);
    }
    return cells;
  }

  /** A cell the quick reading does not follow. */
  private unusual(element: XmlElement, row: number, before: number): [column: number, cell: StoredCell] {
    const { r = "", s = "0", t = "", cm = "", ...others } = element.attributes;
    const column = columnAt(r, 0) || before;
    const [written, value, inline] = ["f", "v", "is"].map((name) => child(element, name));
    const head = Object.entries(written?.attributes ?? {}).map(([k, v]) => `${k}="${v}"`);
    const formula = written && this.formulaOf(head.join(" "), escapeText(textOf(written)), row, column, cm);
    const isSpecial =
      formula === null ||
      (cm !== "" && !formula?.array) ||
      Object.keys(others).length > 0 ||
      element.children.some((n) => typeof n !== "string" && !["f", "v"].includes(n.name));
    return [
      column,
      {
        style: Number(s),
        type: t === "n" ? "" : t,
        text: inline ? textOf(inline) : value ? readValue(textOf(value), t) : null,
        formula: formula === undefined ? null : (formula ?? LEFT_TO_EXCEL),
        whole: isSpecial ? element : null,
      },
    ];
  }
}
