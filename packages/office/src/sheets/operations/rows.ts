// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/operations/rows.ts — changes to the rows and columns of a sheet: some added, inserted, deleted or sorted; tables, totals, formulas, rules and charts follow. */
import { flag, fold, isEmpty, isFields, plainText, unwrapJson, wholeNumber } from "../../input/fields";
import type { Aliases } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { readRecords } from "../../input/records";
import type { Records } from "../../input/records";
import { isFormula, readColumn } from "../../text/quantity";
import { dropLostSeries } from "../content/chart-cache";
import { followRows } from "../moves/attached";
import { growRegion, widenRegion } from "../moves/grow";
import { Shift } from "../moves/shift";
import { shiftSheet } from "../moves/shift-sheet";
import type { Region } from "../cells/region";
import { setWidth } from "../cells/widths";
import { listOf } from "../content/plan";
import { addsUp } from "../content/totals";
import { readSource } from "../content/source";
import { areaText, cellName, columnName } from "../formulas/address";
import type { Area } from "../formulas/address";
import { divisionIn } from "../formulas/division";
import { Formula } from "../formulas/formula";
import { lasting } from "../formulas/number-code";
import { columnReference, dataRows, isSameColumn, rowsOf as rowsOfData } from "../formulas/table";
import { CellError, compare } from "../formulas/values";
import type { Content, Scalar } from "../formulas/values";
import { operation } from "./editor";
import type { Editor } from "./editor";
import { columnOf, columnsIn, dataOf, insertionIn, rowsIn, rowsOf, SHEET, sheetOf, withData } from "./places";
import type { Data } from "./places";

const EXAMPLES = {
  append: { op: "append", sheet: "Sales", rows: [{ Month: "Apr", Revenue: 1400 }] },
  addColumn: { op: "add_column", sheet: "Sales", name: "Margin", formula: "=[Revenue]-[Cost]" },
  sort: { op: "sort", sheet: "Sales", by: "Revenue", descending: true },
};

const ROWS = {
  rows: ["values", "data", "records", "lignes"],
  source: ["file", "fichier", "source_file"],
} satisfies Aliases;

/** The rows to add, under the columns they name: records, lists in the order of the columns, or a file of data. */
async function recordsIn(
  { context }: Editor,
  asked: Asked<keyof typeof ROWS>,
  columns: readonly string[],
): Promise<Records> {
  if (asked.has("source")) return readSource(asked.text("source"), context);
  const given = unwrapJson(asked.required("rows", EXAMPLES.append));
  const isOne = isFields(given)
    ? !Object.values(given).some(Array.isArray)
    : Array.isArray(given) && !given.some((value) => typeof value === "object" && value !== null);
  const rows = isOne ? [given] : given;
  if (!Array.isArray(rows) || !rows.every(Array.isArray)) return readRecords(rows, asked.where);
  const lists = rows as unknown[][];
  const wide = lists.find((row) => row.length > columns.length);
  if (wide)
    throw asked.refuse(`a row has ${wide.length} values for ${columns.length} columns`, {
      fix: `columns: ${columns.join(", ")}`,
    });
  const isHeader = lists[0]?.every((value, i) => fold(value) === fold(columns[i])) ?? false;
  return { headers: [...columns], rows: lists.slice(isHeader ? 1 : 0) };
}

/** Columns of a block whose last rows hold formulas: what they show is computed. */
function computedIn({ region, cells }: Data): Set<number> {
  const { first, last } = dataRows(region);
  const rows = [last, Math.max(first, last - 1)];
  const all = region.columns.map((_, i) => region.area.left + i);
  return new Set(all.filter((column) => rows.every((row) => cells.cell(row, column)?.formula)));
}

/** Writes records in rows that are ready for them; a computed column keeps its formula. */
function writeRecords(editor: Editor, data: Data, start: number, read: Records, asked: Asked<never>): void {
  const { entry, region } = data;
  const computed = computedIn(data);
  const kept = new Set<string>();
  const places = read.headers.map((name) => columnOf(editor, region, name, asked.where));
  for (const [i, values] of read.rows.entries())
    for (const [c, column] of places.entries()) {
      const value = values[c];
      if (isEmpty(value)) continue;
      if (computed.has(column) && (read.literal || !isFormula(value))) kept.add(read.headers[c] ?? "");
      else {
        // A text of a file that starts with "=" is no formula.
        const isText = read.literal && isFormula(value);
        editor.write(entry, start + i, column, isText ? `'${value}` : value, asked.where);
      }
    }
  if (kept.size > 0)
    editor.notes.warn(`${asked.where}: ${[...kept].join(", ")}: computed, the values given were left out`);
}

/** Tells when rows added to some data go through what stands beside it. */
function warnOfCut(editor: Editor, { sheet, area }: Region, at: number, asked: Asked<never>): void {
  const isBeside = (b: Area): boolean => b.left > area.right || b.right < area.left;
  const cut = editor.blocks.find(
    (b) => b.sheet === sheet && isBeside(b.area) && b.area.top < at && b.area.bottom >= at,
  );
  if (cut)
    editor.notes.warn(
      `${asked.where}: the rows added go through ${areaText(cut.area)} too, which has empty rows now`,
    );
}

const append = operation({
  names: ["add_rows", "add_row", "append_rows", "append_row", "ajouter"],
  fields: { ...SHEET, ...ROWS, rows: ["row", ...ROWS.rows] },
  signs: ["rows", "records"],
  run: async (editor, asked) => {
    const data = dataOf(editor, asked);
    const { region, entry, cells } = data;
    const { left, right } = region.area;
    const read = await recordsIn(editor, asked, region.columns);
    if (read.rows.length === 0) throw asked.refuse("no row to add", { example: EXAMPLES.append });
    const { first, last } = dataRows(region);
    // A table that lost all its rows keeps an empty one, to be filled first.
    const isBare = first === last && region.columns.every((_, i) => isWaiting(data, first, left + i));
    const start = isBare ? first : last + 1;
    const end = start + read.rows.length - 1;
    if (end > last && growRegion(editor.book, entry, region, last + 1, end - last))
      warnOfCut(editor, region, last + 1, asked);
    editor.forget();
    for (let row = last + 1; row <= end; row++) cells.continueRow(last, row, left, right);
    writeRecords(editor, data, start, read, asked);
    return `${read.rows.length} row(s) added to ${entry.name}: rows ${start} to ${end}`;
  },
});

/** Whether a cell waits for a value: it holds nothing, or what its formula makes of nothing. */
const isWaiting = ({ cells }: Data, row: number, column: number): boolean =>
  cells.cell(row, column)?.formula != null || cells.isBlank(row, column, column);

const insert = operation({
  names: ["insert_rows", "insert_row", "insert_columns", "insert_column", "inserer"],
  fields: {
    ...SHEET,
    row: ["at", "ligne"],
    column: ["columns", "col", "colonne"],
    before: ["avant"],
    after: ["apres"],
    count: ["n", "nombre", "amount"],
    ...ROWS,
  },
  run: async (editor, asked) => {
    const { book } = editor;
    const { fields } = asked;
    const place = sheetOf(editor, asked);
    const { entry, cells, region } = place;
    const axis = asked.has("column") ? "column" : "row";
    const at = insertionIn(asked, [axis, "before"], (given) =>
      axis === "row" ? rowsIn(asked, given) : columnsIn(editor, place, asked, given),
    );
    if (at === undefined)
      throw asked.refuse("say where", { fix: "row = the row before which to insert, or column" });
    const given = unwrapJson(fields["rows"]);
    const hasValues =
      axis === "row" &&
      (asked.has("source") || ((typeof given === "object" || typeof given === "string") && given !== null));
    const read = hasValues ? await recordsIn(editor, asked, withData(place, asked).region.columns) : null;
    const count = read?.rows.length ?? Math.max(1, wholeNumber(fields["count"]) ?? wholeNumber(given) ?? 1);
    const { first, last } = region ? dataRows(region) : { first: 1, last: 0 };
    if (axis === "row" && region && at >= first && at <= last + 1) {
      if (growRegion(book, entry, region, at, count)) warnOfCut(editor, region, at, asked);
    } else shiftSheet(book, entry, Shift.add(entry.name, axis, at, count));
    const { top, bottom, left, right } = region?.area ?? { top: 1, bottom: 0, left: 1, right: 0 };
    if (axis === "column" && at > left && at <= right)
      for (let row = top; row <= bottom; row++) {
        const beside = book.styles.index({ code: "General" }, cells.styleOf(row, at - 1));
        for (let i = 0; i < count; i++) cells.restyle(row, at + i, beside);
      }
    // The new rows look like those around them.
    const model = at > first && at <= last + 1 ? at - 1 : at === first ? at + count : null;
    if (axis === "row" && region && model !== null)
      for (let i = 0; i < count; i++) cells.continueRow(model, at + i, left, right);
    editor.forget();
    if (read && region) {
      const area = {
        ...region.area,
        top: top + (at <= top ? count : 0),
        bottom: bottom + (at <= last + 1 ? count : 0),
      };
      writeRecords(editor, { ...place, region: { ...region, area } }, at, read, asked);
    }
    return `${count} ${axis}(s) inserted in ${entry.name} before ${axis} ${axis === "row" ? at : columnName(at)}`;
  },
});

/** Places named in a warning. */
const TOLD_MOST = 10;
const told = (places: readonly string[]): string => {
  const more = places.length > TOLD_MOST ? ` and ${places.length - TOLD_MOST} more` : "";
  return `${places.slice(0, TOLD_MOST).join(", ")}${more}`;
};

/** The cells beside some data that go with its rows: a row is deleted across the sheet. */
function besideRows({ region, cells }: Data, rows: readonly number[]): string[] {
  const { top, bottom, left, right } = region.area;
  return rows
    .filter((row) => row >= top && row <= bottom)
    .flatMap((row) =>
      [...cells.row(row).keys()]
        .filter((column) => (column < left || column > right) && !cells.isBlank(row, column, column))
        .map((column) => cellName(row, column)),
    );
}

/** What merged cells show is in the first of them: it goes to the first one that stays. */
function keepMerged(cells: Data["cells"], axis: "row" | "column", removed: ReadonlySet<number>): void {
  for (const { top, left, bottom, right } of cells.merged) {
    const [from, to] =
      axis === "row" ? [top, Math.min(bottom, cells.rows)] : [left, Math.min(right, cells.columns)];
    if (!removed.has(from)) continue;
    let next = from;
    while (next <= to && removed.has(next)) next += 1;
    if (next > to) continue;
    const [row, column] = axis === "row" ? [next, left] : [top, next];
    cells.write(row, column, cells.at(top, left), cells.styleOf(top, left));
  }
}

const remove = operation({
  names: ["delete_rows", "delete_row", "delete_columns", "delete_column", "remove", "supprimer"],
  fields: {
    ...SHEET,
    row: ["rows", "lignes", "ligne", "at"],
    column: ["columns", "col", "colonnes", "colonne"],
    where: ["match", "filter"],
  },
  run: (editor, asked) => {
    if (!asked.has("where", "row", "column"))
      throw asked.refuse("say what to delete", { fix: "row, column or where" });
    const place = sheetOf(editor, asked);
    const { entry, cells, region } = place;
    const axis = asked.has("where", "row") ? "row" : "column";
    const numbers =
      axis === "row" ? rowsOf(editor, place, asked) : columnsIn(editor, place, asked, asked.fields["column"]);
    let removed = numbers;
    if (axis === "row" && region?.part) {
      const named = new Set(numbers);
      const isAll = rowsOfData(region).every((n) => named.has(n));
      const { first } = dataRows(region);
      // A table that keeps its header keeps a row, empty here.
      if (isAll && !named.has(region.area.top)) {
        for (let column = region.area.left; column <= region.area.right; column++)
          if (!cells.cell(first, column)?.formula) cells.write(first, column, null);
        removed = numbers.filter((n) => n !== first);
      }
    }
    const beside = axis === "row" && region ? besideRows({ ...place, region }, removed) : [];
    if (beside.length > 0 && asked.has("where"))
      throw asked.refuse(`these rows also hold ${told(beside)}, beside the data, which would go with them`, {
        fix: `delete them by their numbers if all may go: row = [${removed.join(", ")}]`,
      });
    if (beside.length > 0)
      editor.notes.warn(`${asked.where}: ${told(beside)}, beside the data, went with these rows`);
    keepMerged(cells, axis, new Set(removed));
    const shift = Shift.remove(entry.name, axis, removed);
    const { gone, isFrozen } = dropLostSeries(
      editor.book,
      (reference, home) => shift.reference(reference, home) === null,
    );
    if (gone.length > 0)
      editor.notes.warn(`${asked.where}: the charts no longer show ${gone.join(", ")}, which was deleted`);
    if (isFrozen)
      editor.notes.warn(
        `${asked.where}: the charts keep the names that were deleted as fixed texts, which follow no cell`,
      );
    const broken = shiftSheet(editor.book, entry, shift);
    if (broken.length > 0)
      editor.notes.warn(`${asked.where}: what was deleted was read by ${told(broken)}: #REF! is there now`);
    return `${numbers.length} ${axis}(s) deleted from ${entry.name}`;
  },
});

const addColumn = operation({
  names: ["new_column", "append_column", "ajouter_colonne"],
  fields: {
    ...SHEET,
    name: ["header", "title", "column", "nom"],
    formula: ["formule"],
    values: ["data", "value", "valeurs"],
    before: ["avant"],
    after: ["apres"],
    format: ["number_format"],
  },
  run: (editor, asked) => {
    const { fields, where } = asked;
    const { book, language } = editor;
    const name = plainText(asked.required("name", EXAMPLES.addColumn));
    const data = dataOf(editor, asked);
    const { region, entry, cells } = data;
    if (region.columns.some((c) => isSameColumn(c, name)))
      throw asked.refuse(`column '${name}' exists already`, { fix: "use set to change its values" });
    const { first, last } = dataRows(region);
    const { top, bottom, left, right } = region.area;
    const wanted = insertionIn(asked, ["before"], (given) => columnsIn(editor, data, asked, given));
    const column = Math.min(Math.max(wanted ?? right + 1, left), right + 1);
    const beside = Shift.add(entry.name, "column", column, 1);
    const formula = asked.has("formula")
      ? editor
          .formula(`=${asked.text("formula").replace(/^\s*=/u, "")}`, entry.name, first, where)
          .map((reference) => beside.reference(reference, entry.name))
      : null;
    const values = formula ? [] : listOf(fields["values"]);
    const rows = last - first + 1;
    if (values.length > rows)
      throw asked.refuse(`${values.length} values for ${rows} rows`, { fix: "one for each" });
    if (values.length > 0 && values.length < rows)
      editor.notes.warn(`${where}: ${values.length} values for ${rows} rows: the last ones are empty`);
    const read = readColumn(name, values, language);
    if (read.note) editor.notes.fix(`${where}: ${read.note}`);
    if (read.doubt) editor.notes.warn(`${where}: ${read.doubt}`);
    const code =
      editor.format(fields["format"], where) ?? (formula ? editor.codeOf(formula, name, entry) : read.code);
    // It looks like the nearest column of the same nature, and has a total when others do.
    const isText = formula === null && read.kind === "text";
    const others = region.columns
      .map((_, i) => right - i)
      .sort((a, b) => Math.abs(a + 0.5 - column) - Math.abs(b + 0.5 - column));
    const alike = others.find((c) => (typeof cells.value(first, c) === "string") === isText) ?? right;
    const nameOf = (at: number): string => region.columns[at - left - (at > column ? 1 : 0)] ?? "";
    const isTotalled =
      region.totals && !isText && addsUp(name, code) && others.some((c) => cells.cell(bottom, c)?.formula);
    const isSummed = isTotalled && (formula ? (divisionIn(formula.text, nameOf)?.addsUp ?? true) : true);
    if (isTotalled && !isSummed)
      editor.notes.fix(`${where}: '${name}' has no total: quotients do not add up`);
    widenRegion(book, entry, region, column, { name, formula, isSummed });
    editor.forget();
    const model = beside.anchor(alike);
    const total = region.part
      ? `=SUBTOTAL(109,${columnReference(region.name, name)})`
      : `=SUM(${areaText({ top: first, bottom: last, left: column, right: column })})`;
    const contentAt = (row: number): Content => {
      if (row === top) return name;
      if (row > last) return isSummed ? new Formula(total) : null;
      if (formula) return formula.copy(row - first, 0);
      const value = values[row - first];
      return isFormula(value) ? editor.formula(value, entry.name, row, where) : read.read(value);
    };
    for (let row = top; row <= bottom; row++) {
      const base = cells.styleOf(row, model);
      const own = row > last ? lasting(code) : code;
      const style = own && row >= first ? book.styles.index({ code: own }, base) : base;
      cells.write(row, column, contentAt(row), style);
    }
    setWidth(cells.root, column, Math.max(name.length + 3, 12));
    return `column ${name} added to ${entry.name}: ${areaText({ top, bottom, left: column, right: column })}`;
  },
});

/** Whether a formula of a row reads another one, or fills several cells: moved, it would no longer say the same. */
const readsOtherRows = ({ origin, references }: Formula, row: number): boolean =>
  Boolean(origin.array?.area) ||
  references.some(
    ({ sheet, from }) => sheet === null && from.row !== null && !from.fixedRow && from.row !== row,
  );

/** What stays at the end in any order: errors, then blanks. */
const lastness = (value: Scalar): number => (value === null ? 2 : value instanceof CellError ? 1 : 0);

const sort = operation({
  names: ["order", "order_by", "trier"],
  fields: {
    ...SHEET,
    by: ["column", "key", "colonne", "par"],
    descending: ["desc", "reverse", "decroissant"],
    order: ["direction", "ordre", "sens"],
  },
  signs: ["by"],
  run: (editor, asked) => {
    const { fields, where } = asked;
    const { region, entry, cells } = dataOf(editor, asked);
    const isDown = flag(fields["descending"], /^(?:desc|decr|z)/u.test(fold(fields["order"])));
    const { first, last } = dataRows(region);
    const { left, right } = region.area;
    const keys = listOf(asked.required("by", EXAMPLES.sort)).map((given) => {
      const text = plainText(given);
      const column = columnOf(editor, region, text.replace(/^-/u, ""), where);
      return { column, name: region.columns[column - left] ?? "", isDown: isDown || text.startsWith("-") };
    });
    if (
      !editor.isComputed(
        { region, cells },
        keys.map((k) => k.name),
      )
    )
      throw asked.refuse("some of these formulas are computed by Excel only", {
        fix: "sort by another column",
      });
    if (cells.merged.some((a) => a.bottom >= first && a.top <= last && a.right >= left && a.left <= right))
      throw asked.refuse("some cells of these rows are merged", {
        fix: "sort in Excel once they are separated",
      });
    const lines = rowsOfData(region).map((row) => {
      const values = keys.map(({ column }) => cells.value(row, column));
      return { row, values, kept: cells.take(row, left, right) };
    });
    // A copy reads from its row what the first one reads from its own.
    const seen = new Set<Formula>();
    for (const { row, kept } of lines)
      for (const formula of kept.flatMap((cell) => cell?.formula ?? [])) {
        if (seen.has(formula.origin)) continue;
        seen.add(formula.origin);
        if (readsOtherRows(formula, row))
          throw asked.refuse(
            "some formulas read other rows or fill several cells, sorting would change their meaning",
            { fix: "sort before adding these formulas" },
          );
      }
    lines.sort((a, b) => {
      for (const [i, key] of keys.entries()) {
        const [one = null, other = null] = [a.values[i], b.values[i]];
        const apart = lastness(one) - lastness(other);
        const order = apart || (lastness(one) > 0 ? 0 : compare(one, other) * (key.isDown ? -1 : 1));
        if (order !== 0) return order;
      }
      return 0;
    });
    const hidden = new Set(cells.hiddenRows(true));
    for (const [i, { row, kept }] of lines.entries()) {
      cells.give(first + i, left, kept, row);
      if (hidden.size > 0) cells.hide(first + i, hidden.has(row));
    }
    followRows(editor.book, entry, region.area, new Map(lines.map(({ row }, i) => [row, first + i])));
    const order = keys.map((key) => `${key.name}${key.isDown ? ", largest first" : ""}`);
    return `${entry.name} sorted by ${order.join(", then ")}`;
  },
});

export const rowOperations = { append, insert, delete: remove, add_column: addColumn, sort };
