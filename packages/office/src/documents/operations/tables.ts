// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/tables.ts — changes to the tables of a document: a cell, some rows, or all of them; each keeps the look it had, a new row takes that of its neighbour. */
import { fold, isFields, nearest, plainText, unwrapJson, wholeNumber } from "../../input/fields";
import type { Fields } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { child, childElements, ensure, path, put, removeChildren, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { gridOf } from "../../text/grid";
import type { Grid } from "../../text/grid";
import { decimalsOf, writeNumber } from "../../text/number";
import { held } from "../document";
import { CELL_ORDER, propertiesOf, twips } from "../design/look";
import { cellsOf, columnsOf, rowsOf } from "../content/numbered";
import type { Block } from "../content/numbered";
import { Reader } from "../content/reading";
import { readPictures } from "../content/pictures";
import { copyOf, rewriteLines } from "../content/rewriting";
import { operation } from "./editor";
import type { Editor, Part } from "./editor";

const TABLE = "block p table_index table_number tableau index".split(" ");
const ROW = ["r", "ligne", "row_index", "rows", "line"];
const EXAMPLES = {
  cell: { op: "set_cell", table: 15, row: 2, col: 3, text: "12 %" },
  row: { op: "add_row", table: 15, values: ["Lyon", "12 500 €"] },
  delete: { op: "delete_row", table: 15, row: 4 },
};

/** The rows of a table as they were before the call: they keep their numbers, like the blocks. */
interface Rows {
  parts: Part[];
  /** The names of the columns, from the first row that has them all, and what is under it. */
  names: string[];
  others: string[][];
}
const known = new WeakMap<XmlElement, Rows>();

export function rowsBefore({ document }: Editor, table: XmlElement): Rows {
  const before = known.get(table);
  if (before) return before;
  const parts = [...held(table, "w:tr")].map(({ element, parent }) => ({
    elements: [element],
    outer: { parent, elements: [element] },
  }));
  const texts = new Reader(document).rows(table);
  const most = Math.max(0, ...texts.map((row) => row.length));
  const at = texts.findIndex((row) => row.length === most);
  const rows = { parts, names: texts[at] ?? [], others: texts.slice(at + 1) };
  known.set(table, rows);
  return rows;
}

/** The table an operation names; the only one of the document needs no name. */
function tableIn(
  editor: Editor,
  asked: Asked<"table">,
  example: unknown,
): Rows & { block: Block; table: XmlElement } {
  const tables = editor.blocks.filter(({ kind }) => kind === "table");
  const [only] = tables.length === 1 ? tables : [];
  const number = wholeNumber(asked.fields["table"]);
  const isKnown = tables.some((table) => table.number === number);
  if (only && !isKnown && number !== null)
    editor.notes.fix(`${asked.where}: table ${number} read as ${only.number}, the only one of the document`);
  const block = only && !isKnown ? only : editor.block(asked.required("table", example), asked);
  const [table] = block.elements;
  if (block.kind === "table" && table) return { block, table, ...rowsBefore(editor, table) };
  throw asked.refuse(`block ${block.number} is not a table`, {
    code: "bad_index",
    fix:
      tables.length > 0
        ? `the tables are blocks ${tables.map((t) => t.number).join(", ")}`
        : "the document has none",
  });
}

/** The number of a row, from 1 with the header. */
function numberIn(asked: Asked<never>, given: unknown, parts: readonly Part[]): number {
  const number = wholeNumber(given);
  if (number !== null && number >= 1 && number <= parts.length) return number;
  throw asked.refuse(`the table has no row ${plainText(given)}`, {
    code: "bad_index",
    fix: `its rows go from 1, the header, to ${parts.length}`,
  });
}

/** A row by its number, still there. */
function rowIn(editor: Editor, asked: Asked<never>, given: unknown, parts: readonly Part[]) {
  const number = numberIn(asked, given, parts);
  const part = parts[number - 1];
  const [row] = part?.elements ?? [];
  if (part && row && !editor.isGone(part)) return { number, part, row };
  throw asked.refuse(`row ${number} was deleted by an earlier operation`, {
    code: "bad_index",
    fix: "all the numbers of a call are those of before it",
  });
}

/** What joins a cell to others of its column. */
const mergeOf = (cell: XmlElement | undefined): XmlElement | undefined => path(cell, "w:tcPr", "w:vMerge");
/** Whether a cell goes on with the one above it. */
const goesOn = (cell: XmlElement | undefined): boolean => {
  const merge = mergeOf(cell);
  return merge !== undefined && merge.attributes["w:val"] !== "restart";
};

/** What a model sends for a cell: a number is written in the way of the language. */
const textOfCell = (value: unknown, { language }: Editor): string =>
  typeof value === "number"
    ? writeNumber(value, { divisor: 1, decimals: decimalsOf([value]), before: "", after: "" }, language)
    : plainText(value);

/** The rows to add: one or several, each a list, or an object by the names of the columns. */
function rowsIn(editor: Editor, asked: Asked<"values">, names: readonly string[]): string[][] {
  const given = unwrapJson(asked.required("values", EXAMPLES.row));
  const isRows = Array.isArray(given) && given.some((row) => Array.isArray(row) || isFields(row));
  const byName = (row: Fields): string[] => {
    const cells = names.map(() => "");
    for (const [name, value] of Object.entries(row)) {
      const near = nearest(name, names);
      const at = names.findIndex((known) => fold(known) === fold(name) || known === near);
      if (at < 0)
        throw asked.refuse(`no column is named '${name}'`, { fix: `its columns: ${names.join(", ")}` });
      cells[at] = textOfCell(value, editor);
    }
    return cells;
  };
  return (isRows ? (given as unknown[]) : [given]).map((row) => {
    const cells = isFields(row)
      ? byName(row)
      : (Array.isArray(row) ? row : [row]).map((value) => textOfCell(value, editor));
    if (cells.length <= names.length) return cells;
    throw asked.refuse(`a row has ${cells.length} values, the table ${names.length} columns`, {
      fix: "give a value for each column",
    });
  });
}

/** A new row that looks like another; between cells that are one, its own is part of them. */
function rowLike(
  editor: Editor,
  model: XmlElement,
  under: XmlElement | undefined,
  texts: readonly string[],
): XmlElement {
  const row = copyOf(model);
  const next = columnsOf(under);
  const about = child(row, "w:trPr");
  if (about) removeChildren(about, ({ name }) => name === "w:tblHeader");
  for (const [c, [column, cell]] of [...columnsOf(row)].entries()) {
    const properties = propertiesOf(cell, "w:tcPr");
    const isInside = goesOn(next.get(column));
    removeChildren(properties, ({ name }) => name === "w:vMerge");
    if (isInside) put(properties, x("w:vMerge"), CELL_ORDER);
    if (isInside && texts[c])
      editor.notes.warn(`'${texts[c]}' is left out: column ${c + 1} is one merged cell there`);
    rewriteLines(cell, (isInside ? "" : (texts[c] ?? "")).split("\n"), editor.words);
  }
  return row;
}

/** Takes a row away; what its merged cells say goes to the row under it. */
function removeRow(editor: Editor, table: XmlElement, part: Part): void {
  const [row] = part.elements;
  if (!row) return;
  const all = rowsOf(table);
  const next = columnsOf(all[all.indexOf(row) + 1]);
  for (const [column, cell] of columnsOf(row)) {
    const heir = next.get(column);
    const merge = mergeOf(cell);
    if (!merge || goesOn(cell) || !heir || !goesOn(heir)) continue;
    const properties = child(heir, "w:tcPr");
    if (properties) put(properties, merge, CELL_ORDER);
    heir.children = [
      ...childElements(heir, "w:tcPr"),
      ...childElements(cell).filter((e) => e.name !== "w:tcPr"),
    ];
  }
  editor.remove(part);
}

const setCell = operation({
  names: ["update_cell", "write_cell", "cell", "set_table_cell", "edit_cell"],
  fields: {
    table: TABLE,
    row: ROW,
    col: ["column", "c", "colonne", "col_index", "column_index"],
    text: ["value", "content", "texte", "new_text"],
  },
  signs: ["col", "column"],
  run: async (editor, asked) => {
    const { block, names, parts } = tableIn(editor, asked, EXAMPLES.cell);
    const { number: row, row: line } = rowIn(editor, asked, asked.required("row", EXAMPLES.cell), parts);
    const cells = cellsOf(line);
    const given = asked.required("col", EXAMPLES.cell);
    const named = names.findIndex((name) => fold(name) === fold(given));
    const col = wholeNumber(given) ?? named + 1;
    const cell = cells[col - 1];
    if (!cell)
      throw asked.refuse(`row ${row} has no column ${plainText(given)}`, {
        code: "bad_index",
        fix: `its columns go from 1 to ${cells.length}`,
      });
    // An empty text empties the cell; none is an oversight.
    if (asked.fields["text"] !== "") asked.required("text", EXAMPLES.cell);
    const lines = textOfCell(asked.fields["text"], editor).split("\n");
    await readPictures(lines, editor.context, editor.notes, editor.pictures);
    editor.reword(block, (words, lost) => rewriteLines(cell, lines, words, lost));
    return `table ${block.number}, row ${row}, column ${col} rewritten`;
  },
});

const addRow = operation({
  names: ["append_row", "insert_row", "add_rows", "add_table_row", "ajouter_ligne"],
  fields: {
    table: TABLE,
    values: ["cells", "row_values", "rows", "row", "data", "valeurs"],
    before: ["avant", "before_row"],
    after: ["apres", "after_row"],
  },
  run: async (editor, asked) => {
    const { block, table, names, others, parts } = tableIn(editor, asked, EXAMPLES.row);
    const added = rowsIn(editor, asked, names);
    await readPictures(added.flat(), editor.context, editor.notes, editor.pictures);
    // What sums the others up stays the last.
    const { total } = gridOf(names, others);
    const at = asked.has("before")
      ? numberIn(asked, asked.fields["before"], parts) - 1
      : asked.has("after")
        ? numberIn(asked, asked.fields["after"], parts)
        : parts.length - (total ? 1 : 0);
    const isLike = (part: Part | undefined): part is Part =>
      part !== undefined &&
      !editor.isGone(part) &&
      part.elements.some((row) => cellsOf(row).length === names.length);
    // The rows of a table may be of two colours in turn: the look comes from two rows above.
    const near = [at - 2, at - 1, at].flatMap((i) => (i >= 1 ? [parts[i]] : []));
    const [model] = [...near, ...parts.slice(1), parts[0]].find(isLike)?.elements ?? rowsOf(table);
    if (!model) return `table ${block.number} has no row`;
    // One asked before a row goes there; the others follow the row above.
    const isBefore = asked.has("before") || at === 0;
    const beside = parts[isBefore ? at : at - 1];
    const under = parts.slice(at).find((part) => !editor.isGone(part))?.elements[0];
    editor.put(
      added.map((texts) => rowLike(editor, model, under, texts)),
      beside,
      isBefore ? "before" : "after",
    );
    if (total) editor.notes.warn(`table ${block.number}: its total is a text, change it with set_cell`);
    return `${added.length} row(s) added to table ${block.number}`;
  },
});

const deleteRow = operation({
  names: ["remove_row", "delete_rows", "remove_rows", "supprimer_ligne"],
  fields: { table: TABLE, row: ROW },
  run: (editor, asked) => {
    const { block, table, parts } = tableIn(editor, asked, EXAMPLES.delete);
    const given = asked.required("row", EXAMPLES.delete);
    const rows = (Array.isArray(given) ? given : [given]).map((n) => rowIn(editor, asked, n, parts));
    const numbers = new Map(rows.map(({ number, part }) => [number, part]));
    if (numbers.size === rowsOf(table).length)
      throw asked.refuse("a table keeps at least one row", {
        fix: `{op: 'delete', block: ${block.number}} removes it`,
      });
    for (const [, part] of [...numbers].sort(([a], [b]) => a - b)) removeRow(editor, table, part);
    return `${numbers.size} row(s) deleted from table ${block.number}`;
  },
});

/** The rows of a table, one for each of `count`, with their cells: they keep their look, those added take that of the row before the last. */
function rowsFor(
  olds: readonly XmlElement[],
  count: number,
  columns: number,
): { row: XmlElement; cells: XmlElement[] }[] {
  const extra = olds.at(-2) ?? olds[0];
  const used = new Set<XmlElement>();
  return Array.from({ length: count }, (_, r) => {
    const isLast = r === count - 1 && count !== olds.length;
    const model = (isLast ? olds.at(-1) : (olds[r] ?? extra)) ?? x("w:tr", null, x("w:tc", null, x("w:p")));
    const row = used.has(model) ? copyOf(model) : model;
    used.add(model);
    // A cell for each column: those a merge had joined are apart again.
    const known = cellsOf(row);
    const spare = known.at(-1) ?? x("w:tc", null, x("w:p"));
    const cells = Array.from({ length: columns }, (_, c) => known[c] ?? copyOf(spare));
    row.children = [...childElements(row).filter(({ name }) => /^w:(?:tblPrEx|trPr)$/u.test(name)), ...cells];
    return { row, cells };
  });
}

/** Gives a table other columns, all alike; returns the width of one, or null when it has as many already. */
function resizeColumns(table: XmlElement, count: number): string | null {
  const grid = child(table, "w:tblGrid");
  const widths = childElements(grid, "w:gridCol").map((column) => Number(column.attributes["w:w"] ?? 0));
  if (widths.length === count) return null;
  const width = String(Math.round((widths.reduce((a, b) => a + b, 0) || twips(450)) / count));
  if (grid) grid.children = Array.from({ length: count }, () => x("w:gridCol", { "w:w": width }));
  return width;
}

/** Rewrites a table, in the look it has. */
export function rewriteTable(editor: Editor, table: XmlElement, { headers, rows }: Grid): void {
  const all = headers.length > 0 ? [headers, ...rows] : rows;
  const count = Math.max(...all.map((row) => row.length));
  const olds = [...held(table, "w:tr")];
  const written = rowsFor(
    olds.map(({ element }) => element),
    all.length,
    count,
  );
  const width = resizeColumns(table, count);
  for (const [r, { cells }] of written.entries())
    for (const [c, cell] of cells.entries()) {
      const properties = propertiesOf(cell, "w:tcPr");
      removeChildren(properties, ({ name }) => /^w:(?:gridSpan|[vh]Merge)$/u.test(name));
      if (width !== null)
        ensure(properties, "w:tcW", CELL_ORDER).attributes = { "w:w": width, "w:type": "dxa" };
      rewriteLines(cell, (all[r]?.[c] ?? "").split("\n"), editor.words);
    }
  const [first] = olds;
  const parent = first?.parent ?? table;
  const at = first ? parent.children.indexOf(first.element) : parent.children.length;
  for (const old of olds) removeChildren(old.parent, (element) => element === old.element);
  parent.children.splice(at, 0, ...written.map(({ row }) => row));
  // The numbers are now those of the new rows.
  known.delete(table);
}

export const tableOperations = { set_cell: setCell, add_row: addRow, delete_row: deleteRow };
