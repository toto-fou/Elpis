// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/compose.ts — turns the sheets planned into cells, each once those it reads are: titles, key figures, tables and summaries, with formulas completed and moved to their place. */
import type { Theme } from "../../design/theme";
import { OfficeError } from "../../input/error";
import { fold, isEmpty, Notes, plainText, rename } from "../../input/fields";
import type { Fields } from "../../input/fields";
import type { Language } from "../../text/language";
import { isFormula, readColumn } from "../../text/quantity";
import type { Region } from "../cells/region";
import { charactersOf } from "../cells/widths";
import { highlight } from "../design/highlight";
import type { CellLook } from "../design/styles";
import { isSameName } from "../formulas/address";
import { Calculator } from "../formulas/calculator";
import { Formula } from "../formulas/formula";
import { normalizeFormula } from "../formulas/normalize";
import { showsClock, showsDate } from "../formulas/number-code";
import { resultCode } from "../formulas/result-code";
import type { CalculatedSheet } from "../formulas/sheet-values";
import { rowReference, rowsOf } from "../formulas/table";
import type { TableArea } from "../formulas/table";
import { expandNames, namesToCells } from "../formulas/table-formula";
import { UnreadFormula } from "../formulas/tree";
import type { Content } from "../formulas/values";
import type { Workbook } from "../workbook";
import type { TableValues } from "./chart";
import { Draft } from "./draft";
import type { DraftTable } from "./draft";
import { asShare, askedFormat } from "./formats";
import { PIVOT_FIELDS, shapePivot } from "./pivot";
import { fitTable, isOnePage, mapOf, pageEnds } from "./plan";
import type { Cards, Plan } from "./plan";
import { composeTable } from "./table";

/** Width of a sheet of key figures and charts, in pixels, and the least of a card. */
export const BOARD_WIDTH = 1_040;
const CARD_CHARACTERS = 20;
/** What a formula says of an empty cell or of an error itself. */
const GUARD = /ERR(?:OR|EUR)\(|(?:IFNA|ISNUMBER|ISBLANK|ESTNUM|ESTVIDE)\(|(?:=|<>)\s*""/iu;

/** What the sheets are added to, and how they are written. */
export interface Setting {
  book: Workbook;
  theme: Theme;
  language: Language;
  notes: Notes;
  /** Today, as a day number. */
  now: number;
  /** Blocks of data already in the workbook. */
  blocks: readonly Region[];
}

export class Composer {
  readonly setting: Setting;
  readonly calculator: Calculator;
  readonly tables: readonly TableArea[];
  private readonly plans: readonly Plan[];
  private readonly drafts = new Map<Plan, Draft>();
  /** Sheets being composed: none of their values can be read yet. */
  private readonly composing = new Set<Plan>();

  constructor(plans: readonly Plan[], setting: Setting) {
    const { book, now, blocks } = setting;
    this.plans = plans;
    this.setting = setting;
    this.tables = [...plans.flatMap((p) => p.table ?? []), ...blocks];
    const sheet = (name: string): CalculatedSheet | undefined => {
      const plan = this.planOf(name);
      if (plan && this.composing.has(plan)) throw new UnreadFormula(`sheet ${name} depends on itself`);
      return plan ? this.draft(plan) : book.cellsOf(name);
    };
    this.calculator = new Calculator({ sheet, tables: this.tables, name: book.meaning, now });
  }

  /** Values and formats of the cells of a sheet, wherever it comes from. */
  cellsOf(sheet: string): TableValues {
    const plan = this.planOf(sheet);
    const cells = plan ? undefined : this.setting.book.cellsOf(sheet);
    return {
      value: (row, column) => this.calculator.value(sheet, row, column) ?? null,
      code: (row, column) => {
        if (plan) return this.draft(plan).look(row, column)?.code ?? "";
        const code = cells?.codeOf(row, column) ?? "";
        return code === "General" ? "" : code;
      },
    };
  }

  /** The sheet of a plan, composed once, after those it depends on. */
  draft(plan: Plan): Draft {
    const known = this.drafts.get(plan);
    if (known) return known;
    const draft = new Draft(plan.name);
    this.drafts.set(plan, draft);
    this.composing.add(plan);
    this.fill(plan, draft);
    this.composing.delete(plan);
    return draft;
  }

  private fill(plan: Plan, draft: Draft): void {
    const { theme } = this.setting;
    const { spec, table } = plan;
    let row = 1;
    if (!isEmpty(spec["title"])) {
      draft.set(row, 1, plainText(spec["title"]), { bold: true, size: 16, color: theme.accentInk }, true);
      draft.heights.set(row++, 27);
    }
    if (!isEmpty(spec["note"]))
      draft.set(row, 1, plainText(spec["note"]), { size: 10.5, color: theme.muted }, true);
    if (plan.pivot && table) this.summarise(plan, plan.pivot, table);
    if (table && plan.records) composeTable(this, plan, table, plan.records, draft);
    if (plan.cards) this.cards(plan, plan.cards, draft);
    if (table === null) this.board(plan, draft);
    draft.landscape = table === null || plan.charts.length > 0;
    if (table && plan.charts.length > 0 && isOnePage(table)) {
      draft.breaks = pageEnds(plan);
      draft.onePage = draft.breaks.length === 0;
    }
    if (table && !isEmpty(spec["highlight"])) {
      const rows = rowsOf(table);
      const cells = {
        values: (column: number) => rows.map((r) => draft.at(r, column)),
        code: (column: number) => draft.look(rows[0] ?? 0, column)?.code ?? "",
      };
      const { styles } = this.setting.book;
      draft.conditions.push(...highlight(spec["highlight"], table, cells, { ...this.setting, styles }));
    }
  }

  private planOf(sheet: string): Plan | undefined {
    return this.plans.find((p) => isSameName(p.name, sheet));
  }

  /** Makes sure the summaries a formula names have their columns. */
  private prepare(formula: string, own: Plan): void {
    const text = formula.toLowerCase();
    const isRead = (name: string): boolean => text.includes(`${name.toLowerCase()}[`);
    for (const plan of this.plans)
      if (plan !== own && plan.pivot && plan.table && (isRead(plan.name) || isRead(plan.table.name)))
        this.draft(plan);
  }

  /** A formula of the request as it is stored: names completed, cells moved under the title of each sheet. `row` is its own, the header being the first. */
  formula(text: string, plan: Plan, own: DraftTable | null, where: string, row = 2): Formula {
    const { book, blocks, notes } = this.setting;
    this.prepare(text, plan);
    const moved = new Formula(expandNames(text, own, this.tables, row, where, notes)).map((reference) => {
      const down = (this.planOf(reference.sheet?.split(":")[0] ?? plan.name)?.top ?? 1) - 1;
      const move = (corner: typeof reference.from): typeof reference.from => ({
        ...corner,
        row: corner.row === null ? null : corner.row + down,
      });
      const { from, to } = reference;
      return down === 0 ? reference : { ...reference, from: move(from), to: to && move(to) };
    }).text;
    const { sheets, names } = book.scope;
    const scope = {
      sheets: [...this.plans.map((p) => p.name), ...sheets],
      names: [...this.tables.map((t) => t.name), ...names],
      notes,
    };
    const plain = blocks.filter((b) => b.part === null);
    return book.formula(normalizeFormula(namesToCells(moved, plain, plan.name, row), where, scope));
  }

  /** The format a result deserves, from the first cells of data its formula reads. */
  codeOfResult(formula: string, header: string, plan: Plan): string {
    const codeAt = (name: string | null, row: number, column: number): string => {
      const sheet = name ?? plan.name;
      const top = this.planOf(sheet)?.top ?? this.tables.find((t) => t.sheet === sheet)?.area.top ?? 0;
      return this.cellsOf(sheet).code(Math.max(row, top + 1), column);
    };
    return resultCode(formula, header, codeAt, this.tables, this.setting.language);
  }

  /** Gives a sheet the rows and the formulas of the summary it asks for. */
  private summarise(plan: Plan, request: Fields, table: DraftTable): void {
    const { language, notes } = this.setting;
    const { spec, name } = plan;
    const where = `sheet '${name}'`;
    const others = this.tables.filter((t) => t !== table);
    const wanted = fold(plainText(rename(request, PIVOT_FIELDS, new Notes()).from));
    const source = wanted ? others.find((t) => [fold(t.name), fold(t.sheet)].includes(wanted)) : others[0];
    if (source === undefined)
      throw new OfficeError(`${where}: pivot has no table to summarise`, {
        code: "bad_table",
        fix: `from = one of: ${others.map((t) => t.sheet).join(", ") || "add a sheet with the data"}`,
      });
    const owner = this.planOf(source.sheet);
    if (owner) this.draft(owner);
    const cells = this.cellsOf(source.sheet);
    const placeOf = (column: string): number => source.area.left + source.columns.indexOf(column);
    const codeOf = (column: string): string => cells.code(source.area.top + 1, placeOf(column));
    const read = {
      table: source,
      values: (column: string) => rowsOf(source).map((row) => cells.value(row, placeOf(column))),
      isDate: (column: string) => showsDate(codeOf(column)),
      clock: (column: string) => (showsClock(codeOf(column)) ? codeOf(column) : null),
    };
    const { records, totals, formulas, formats, hasGaps } = shapePivot(request, read, language, notes, where);
    table.columns = [...new Set([...records.headers, ...Object.keys(formulas), ...table.columns])];
    // What reads a cell left empty on its row is empty too, unless it says what it is then; an error of its own stays.
    const gaps = Object.keys(formulas).filter((name) => hasGaps && formulas[name]?.includes('""'));
    const own = Object.entries(mapOf(spec["formulas"])).map(([column, given]) => {
      const text = plainText(given).replace(/^\s*=/u, "");
      if (gaps.length === 0 || GUARD.test(text)) return [column, given] as const;
      this.prepare(text, plan);
      const about = `${where}, column '${column}'`;
      const whole = expandNames(text, table, this.tables, 2, about, new Notes());
      const read = gaps.map((gap) => rowReference(table.name, gap)).filter((cell) => whole.includes(cell));
      if (read.length === 0) return [column, given] as const;
      gaps.push(column);
      const isEmpty = read.map((cell) => `${cell}=""`).join(",");
      return [column, `=IF(${read.length > 1 ? `OR(${isEmpty})` : isEmpty},"",${text})`] as const;
    });
    plan.records = records;
    plan.totals = totals;
    plan.spec = {
      ...spec,
      formulas: { ...formulas, ...Object.fromEntries(own) },
      formats: { ...formats, ...mapOf(spec["formats"]) },
    };
    fitTable(table, records.rows.length);
  }

  /** Key figures: a label, a large number, a note, on a tinted card per column. */
  private cards(plan: Plan, { items, across, height, noted, top }: Cards, draft: Draft): void {
    const { theme, language, notes } = this.setting;
    const card: CellLook = {
      fill: theme.accentFaint,
      left: theme.accent,
      indent: 1,
      align: "left",
      middle: true,
    };
    for (const [i, { label: name, value, note, format }] of items.entries()) {
      const row = top + Math.floor(i / across) * height;
      const column = (i % across) + 1;
      const label = plainText(name);
      const where = `sheet '${plan.name}', kpi '${label}'`;
      const asked = askedFormat(format, language, where, notes);
      if (asked?.note) notes.fix(`${where}: ${asked.note}`);
      let content: Content;
      let code = asked?.code ?? "";
      if (isFormula(value)) {
        content = this.formula(value, plan, null, where);
        code ||= this.codeOfResult(content.text, label, plan);
      } else {
        const read = readColumn(label, [value], language);
        content = read.read(value);
        if (asked?.kind === "percent" && read.kind === "number")
          content = asShare([content], where, notes)[0] ?? null;
        code ||= read.code;
      }
      draft.set(row, column, label, { ...card, size: 10, color: theme.inkSoft });
      draft.set(row + 1, column, content, { ...card, size: 18, bold: true, color: theme.accentInk, code });
      if (noted)
        draft.set(row + 2, column, plainText(note) || null, { ...card, size: 9, color: theme.muted });
      draft.widths.set(column, CARD_CHARACTERS);
      draft.heights.set(row, 20);
      draft.heights.set(row + 1, 30);
    }
  }

  /** A sheet without a table: columns of one width, so that cards and charts line up. */
  private board({ cards }: Plan, draft: Draft): void {
    const columns = cards && cards.across > 1 ? cards.across : 4;
    for (let column = 1; column <= columns; column++)
      draft.widths.set(column, charactersOf(BOARD_WIDTH / columns));
    draft.columns = Math.max(draft.columns, columns);
    draft.onePage = true;
  }
}
