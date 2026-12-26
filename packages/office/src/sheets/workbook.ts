// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/workbook.ts — a workbook as its sheets, shared texts, formats, names and tables: a new one, or one opened to be read or changed. */
import type { Theme } from "../design/theme";
import { THEME_TYPE, themePart } from "../design/theme-part";
import { OfficeError } from "../input/error";
import type { Fields, Notes } from "../input/fields";
import { OfficePackage } from "../ooxml/package";
import {
  child,
  childElements,
  descendants,
  ensure,
  put,
  removeChildren,
  SHEET_NAMESPACE,
  textOf,
  x,
} from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";
import { arrayMark, blankMetadata } from "./cells/array-mark";
import { SheetCells } from "./cells/cells";
import { SAMPLE_MOST, SharedTexts } from "./cells/shared-texts";
import { blankStyles, Styles } from "./design/styles";
import { isSameName, readArea, TEXT_MOST } from "./formulas/address";
import { Calculator } from "./formulas/calculator";
import type { Effort } from "./formulas/column";
import { Formula } from "./formulas/formula";
import type { TableArea } from "./formulas/table";
import { isWide, UnreadFormula, worksByCell } from "./formulas/tree";
import { removeListed } from "./moves/areas";
import { WORKBOOK_ORDER } from "./order";

const MAIN = "xl/workbook.xml";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
export const SHEET_TYPE = `${TYPE}worksheet+xml`;
export const TABLE_TYPE = `${TYPE}table+xml`;
const TEXTS_TYPE = `${TYPE}sharedStrings+xml`;

/** Times the formulas that fill several cells are given their place: each may read what another fills. */
const SETTLED_MOST = 8;

/** A table of the workbook, with its part. */
type Table = TableArea & { part: string };

export interface SheetEntry {
  name: string;
  part: string;
  hidden: boolean;
  /** Its element in the list of sheets. */
  element: XmlElement;
}

export class Workbook {
  readonly file: OfficePackage;
  readonly styles: Styles;
  readonly texts: SharedTexts;
  private readonly textsPart: string;
  private readonly main: string;
  private readonly opened = new Map<string, SheetCells>();
  /** Whether something was written since the formulas were computed, or another program left them to be. */
  isStale: boolean;
  /** What computing them for a reader found. */
  private found: Fields | null = null;

  private constructor(file: OfficePackage, main: string) {
    this.file = file;
    this.main = main;
    this.styles = new Styles(
      file.edit(
        this.part("styles", "xl/styles.xml", `${TYPE}styles+xml`, () =>
          x("styleSheet", { xmlns: SHEET_NAMESPACE }),
        ),
      ),
    );
    this.textsPart = this.part("sharedStrings", "xl/sharedStrings.xml", TEXTS_TYPE, () =>
      x("sst", { xmlns: SHEET_NAMESPACE }),
    );
    this.texts = new SharedTexts(file.text(this.textsPart));
    const { fullCalcOnLoad = "", calcId } = child(file.xml(main), "calcPr")?.attributes ?? {};
    this.isStale = calcId !== undefined && /^(?:1|true)$/u.test(fullCalcOnLoad);
  }

  /** The part related to the workbook, created when the file has none. */
  private part(kind: string, name: string, type: string, create: () => XmlElement): string {
    const known = this.file.first(this.main, kind);
    if (known !== undefined) return known;
    this.file.set(name, create(), type);
    this.file.relate(this.main, kind, name);
    return name;
  }

  static create(theme: Theme): Workbook {
    const file = new OfficePackage();
    file.set(
      MAIN,
      x("workbook", { xmlns: SHEET_NAMESPACE }, x("bookViews", null, x("workbookView")), x("sheets")),
      `${TYPE}sheet.main+xml`,
    );
    file.relate("", "officeDocument", MAIN);
    file.set("xl/theme/theme1.xml", themePart(theme), THEME_TYPE);
    file.relate(MAIN, "theme", "xl/theme/theme1.xml");
    file.set("xl/styles.xml", blankStyles(theme), `${TYPE}styles+xml`);
    file.relate(MAIN, "styles", "xl/styles.xml");
    return new Workbook(file, MAIN);
  }

  static open(bytes: Uint8Array): Workbook {
    const file = OfficePackage.open(bytes);
    const main = file.first("", "officeDocument");
    if (
      main === undefined ||
      !/spreadsheetml|ms-excel/u.test(file.contentType(main)) ||
      file.contentType(main).includes("binary")
    )
      throw new OfficeError("the file is not an Excel workbook", {
        code: "wrong_format",
        fix: "give an .xlsx or .xlsm file (.xls and .xlsb are not read: save them as .xlsx first)",
      });
    return new Workbook(file, main);
  }

  private get root(): XmlElement {
    return this.file.edit(this.main);
  }

  get sheets(): SheetEntry[] {
    return childElements(child(this.file.xml(this.main), "sheets"), "sheet").flatMap((element) => {
      const part = this.file.related(this.main, element.attributes["r:id"]);
      const name = element.attributes["name"] ?? "";
      // A chart sheet or a macro sheet has no cells.
      return part !== undefined && this.file.contentType(part) === SHEET_TYPE
        ? [{ name, part, element, hidden: (element.attributes["state"] ?? "visible") !== "visible" }]
        : [];
    });
  }

  /** The names taken, those of chart sheets too. */
  get sheetNames(): string[] {
    const all = childElements(child(this.file.xml(this.main), "sheets"), "sheet");
    return all.map(({ attributes }) => attributes["name"] ?? "");
  }

  /** The sheet of this name, or of this number from 1; the first visible one when nothing is asked. */
  sheet(wanted: unknown): SheetEntry {
    const { sheets } = this;
    const text =
      typeof wanted === "string" ? wanted.trim() : typeof wanted === "number" ? String(wanted) : "";
    const found = text
      ? (sheets.find((s) => isSameName(s.name, text)) ?? sheets[/^\d+$/u.test(text) ? Number(text) - 1 : -1])
      : (sheets.find((s) => !s.hidden) ?? sheets[0]);
    if (found === undefined)
      throw new OfficeError(`sheet '${text}' does not exist`, {
        code: "bad_sheet",
        fix: `sheets of this workbook: ${sheets.map((s) => s.name).join(", ")}`,
      });
    return found;
  }

  /** Whether its days are counted from 1904, as old Macs did. */
  get isFrom1904(): boolean {
    const { date1904 = "" } = child(this.file.xml(this.main), "workbookPr")?.attributes ?? {};
    return /^(?:1|true)$/u.test(date1904);
  }

  /** The theme of the file, when it has one. */
  get themeRoot(): XmlElement | null {
    const part = this.file.first(this.main, "theme");
    return part ? this.file.xml(part) : null;
  }

  rename(entry: SheetEntry, name: string): void {
    this.file.edit(this.main);
    entry.element.attributes["name"] = name;
  }

  /** The cells of a sheet, read once. */
  cells(entry: SheetEntry): SheetCells {
    const cells = this.opened.get(entry.part) ?? new SheetCells(this, entry.part);
    this.opened.set(entry.part, cells);
    return cells;
  }

  /** The mark of the formulas whose result fills as many cells as it needs. */
  get arrayMark(): string {
    const part = this.part("sheetMetadata", "xl/metadata.xml", `${TYPE}sheetMetadata+xml`, blankMetadata);
    return arrayMark(this.file.edit(part));
  }

  /** A formula as a cell of this workbook holds it: marked when it works cell by cell. */
  formula(text: string): Formula {
    const formula = new Formula(text);
    try {
      const names = (name: string): boolean => {
        const meaning = this.meaning(name, "");
        return meaning !== undefined && isWide(meaning.tree, () => false);
      };
      return worksByCell(formula.tree, names) ? formula.over({ area: null, mark: this.arrayMark }) : formula;
    } catch (error) {
      if (error instanceof UnreadFormula) return formula;
      throw error;
    }
  }

  /** The sheets and the names its formulas may use. */
  get scope(): { sheets: string[]; names: string[] } {
    const names = [...this.names.map((n) => n.attributes["name"] ?? ""), ...this.tables.map((t) => t.name)];
    return { sheets: this.sheets.map((s) => s.name), names };
  }

  private calculator(now: number, effort?: Effort): Calculator {
    const { tables, meaning: name } = this;
    return new Calculator({ sheet: (wanted) => this.cellsOf(wanted), tables, name, now }, effort);
  }

  /** Gives the formulas that fill several cells those their result takes now: one may change what another reads. */
  private settle(now: number, effort?: Effort): void {
    for (let pass = 0; pass < SETTLED_MOST; pass++) {
      const calculator = this.calculator(now, effort);
      let isChanged = false;
      for (const entry of this.sheets) {
        const cells = this.cells(entry);
        for (const found of cells.growing()) {
          const size = calculator.extent(entry.name, found.row, found.column);
          if (size && cells.resize(found, size)) isChanged = true;
        }
      }
      if (!isChanged) return;
    }
  }

  /** Computes every formula again after a change; returns what the model should know. An effort given is shared with other computations. */
  recalculate(now: number, effort?: Effort): Fields {
    this.settle(now, effort);
    const calculator = this.calculator(now, effort);
    for (const entry of this.sheets) {
      const cells = this.cells(entry);
      for (const { row, column, cell } of cells.formulas())
        cells.setResult(row, cell, calculator.stored(entry.name, row, column));
    }
    this.isStale = false;
    return calculator.report();
  }

  /** Computes what another program left to be computed, before some rows are read, all by default; returns what the model should know. */
  complete(now: number, cells: SheetCells, rows: readonly number[] = cells.rowNumbers()): Fields {
    const isLeft = (row: number): boolean =>
      cells.row(row).some((cell) => cell?.formula && cell.text === null);
    if (this.isStale || (this.found === null && rows.some(isLeft))) this.found = this.recalculate(now);
    return this.found ?? {};
  }

  /** The first texts, enough to tell the language: some programs keep them in the cells. */
  sample(): string[] {
    const found = this.texts.sample();
    if (found.length > 0) return found;
    for (const cells of this.sheets.map((entry) => this.cells(entry)))
      for (const { row, column } of cells.all()) {
        const value = cells.value(row, column);
        if (typeof value === "string") found.push(value);
        if (found.length >= SAMPLE_MOST) return found;
      }
    return found;
  }

  /** The cells of the sheet of this name, whatever its case. */
  cellsOf(name: string): SheetCells | undefined {
    const entry = this.sheets.find((s) => isSameName(s.name, name));
    return entry && this.cells(entry);
  }

  /** What a defined name stands for, seen from a sheet: its own names come first. */
  readonly meaning = (name: string, sheet: string): Formula | undefined => {
    const at = childElements(child(this.file.xml(this.main), "sheets")).findIndex(
      (s) => s.attributes["name"]?.toLowerCase() === sheet,
    );
    const same = this.names.filter((n) => n.attributes["name"]?.toLowerCase() === name);
    const found =
      same.find((n) => n.attributes["localSheetId"] === String(at)) ??
      same.find((n) => n.attributes["localSheetId"] === undefined);
    return found && new Formula(`=${textOf(found)}`);
  };

  /** Takes away the link from a part to another; returns its id. */
  unlink(from: string, to: string): string | undefined {
    const id = this.file.relations(from).find((link) => link.target === to)?.id;
    if (id !== undefined) this.file.unrelate(from, id);
    return id;
  }

  /** Reserves the part of a new sheet and lists it; its content is set by the caller. */
  addSheet(name: string): string {
    const part = this.file.free("xl/worksheets/sheet{n}.xml");
    const list = ensure(this.root, "sheets", WORKBOOK_ORDER);
    const id = Math.max(0, ...childElements(list).map((s) => Number(s.attributes["sheetId"]))) + 1;
    // The part must exist to be related: its content comes next.
    this.file.set(part, x("worksheet", { xmlns: SHEET_NAMESPACE }, x("sheetData")), SHEET_TYPE);
    list.children.push(
      x("sheet", { name, sheetId: id, "r:id": this.file.relate(this.main, "worksheet", part) }),
    );
    return part;
  }

  /** Removes a sheet with everything only it used. */
  removeSheet(entry: SheetEntry): void {
    const list = ensure(this.root, "sheets", WORKBOOK_ORDER);
    const at = childElements(list).indexOf(entry.element);
    removeChildren(list, (e) => e === entry.element);
    this.unlink(this.main, entry.part);
    this.opened.delete(entry.part);
    for (const name of [...this.names]) {
      const local = name.attributes["localSheetId"];
      if (local === String(at)) this.removeName(name);
      else if (local !== undefined && Number(local) > at)
        name.attributes["localSheetId"] = String(Number(local) - 1);
    }
    const view = child(child(this.root, "bookViews"), "workbookView");
    if (view) {
      // The sheet on screen stays the same one: two would be selected, and written in together.
      const active = Number(view.attributes["activeTab"] ?? 0);
      const shown = childElements(list).findIndex((e) => (e.attributes["state"] ?? "visible") === "visible");
      view.attributes["activeTab"] = String(active === at ? shown : active - Number(active > at));
      delete view.attributes["firstSheet"];
    }
    this.file.prune();
  }

  /** Defined names: named cells, print areas, repeated rows. */
  get names(): XmlElement[] {
    return childElements(child(this.file.xml(this.main), "definedNames"), "definedName");
  }

  /** The sheet a name is kept to; "" for one of the whole workbook. */
  scopeOf({ attributes }: XmlElement): string {
    const at = attributes["localSheetId"];
    const sheets = childElements(child(this.file.xml(this.main), "sheets"));
    return at === undefined ? "" : (sheets[Number(at)]?.attributes["name"] ?? "");
  }

  /** The parts that tell what the pivot tables read. */
  get pivotSources(): string[] {
    return this.linked(this.main, "pivotCacheDefinition");
  }

  /** Adds a name, for one sheet only when its part is given. */
  addName(name: string, target: string, part: string): void {
    const place = childElements(child(this.root, "sheets")).findIndex(
      (s) => this.file.related(this.main, s.attributes["r:id"]) === part,
    );
    ensure(this.root, "definedNames", WORKBOOK_ORDER).children.push(
      x("definedName", { name, localSheetId: place }, target),
    );
  }

  private removeName(name: XmlElement): void {
    removeListed(this.root, "definedNames", (e) => e === name);
  }

  /** The tables of the workbook, with the sheet and the block of each. */
  get tables(): Table[] {
    return this.sheets.flatMap(({ part, name }) => this.tablesOn(part, name));
  }

  /** The tables of one sheet, given by its part. */
  tablesOn(sheetPart: string, sheet = ""): Table[] {
    return this.linked(sheetPart, "table").flatMap((part) => {
      const table = this.file.xml(part);
      const { attributes } = table;
      const area = readArea(attributes["ref"] ?? "");
      if (area === null) return [];
      const name = attributes["displayName"] ?? attributes["name"] ?? "";
      const columns = [...descendants(table, "tableColumn")].map((c) => c.attributes["name"] ?? "");
      const totals = Number(attributes["totalsRowCount"] ?? 0) > 0;
      return [{ name, sheet, area, columns, totals, isBare: attributes["headerRowCount"] === "0", part }];
    });
  }

  /** The parts of a kind another one leads to. */
  private linked(of: string, kind: string): string[] {
    const links = this.file.relations(of).filter((link) => link.kind === kind && this.file.has(link.target));
    return links.map(({ target }) => target);
  }

  /** The drawing of a sheet, when it has one, and the parts of its charts. */
  drawn({ part }: SheetEntry): { drawing: string | undefined; charts: string[] } {
    const drawing = this.file.first(part, "drawing");
    return { drawing, charts: drawing === undefined ? [] : this.linked(drawing, "chart") };
  }

  /** The charts of all the sheets, those that hold nothing else too, each with the name of its sheet. */
  get charts(): { part: string; home: string }[] {
    return childElements(child(this.file.xml(this.main), "sheets"), "sheet").flatMap(({ attributes }) => {
      const sheet = this.file.related(this.main, attributes["r:id"]);
      const drawing = sheet && this.file.first(sheet, "drawing");
      const parts = drawing ? [...this.linked(drawing, "chart"), ...this.linked(drawing, "chartEx")] : [];
      return parts.map((part) => ({ part, home: attributes["name"] ?? "" }));
    });
  }

  /** The bytes of the workbook; Excel is asked to compute everything again when it opens it. */
  async save(): Promise<Uint8Array> {
    const { root, file } = this;
    for (const [part, cells] of this.opened) if (cells.changed) file.set(part, cells.bytes(), SHEET_TYPE);
    const calculation = ensure(root, "calcPr", WORKBOOK_ORDER);
    calculation.attributes["fullCalcOnLoad"] = "1";
    // The number of the program that computed last: without it, the results are known to be right.
    delete calculation.attributes["calcId"];
    // The order of the last computation is no longer the right one.
    const order = file.first(this.main, "calcChain");
    if (order !== undefined) {
      this.unlink(this.main, order);
      file.delete(order);
    }
    if (this.texts.isChanged) file.set(this.textsPart, this.texts.bytes(), TEXTS_TYPE);
    const list = child(root, "sheets");
    if (list) put(root, list, WORKBOOK_ORDER);
    return file.write();
  }
}

/** Tells of the texts longer than a cell holds. */
export function warnOfCuts({ texts }: Workbook, notes: Notes): void {
  if (texts.cut > 0) notes.warn(`${texts.cut} text(s) cut: a cell holds ${TEXT_MOST} characters`);
  if (texts.cleaned > 0) notes.warn(`${texts.cleaned} text(s) written without their control characters`);
}
