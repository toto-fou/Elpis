// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/operations/cells.ts — changes to cells: their values and formulas, by their names or by what their row holds, and their look. */
import { readColor } from "../../design/color";
import { choose, flag, fold, isFields, plainText, unwrapJson } from "../../input/fields";
import type { Aliases } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { isFormula } from "../../text/quantity";
import type { Place } from "../cells/region";
import { fittedWidth, setWidth } from "../cells/widths";
import type { CellLook } from "../design/styles";
import { areaText, columnName } from "../formulas/address";
import type { Area } from "../formulas/address";
import { operation } from "./editor";
import type { Editor } from "./editor";
import { areasOf, cellsAt, columnsIn, rowsOf, SHEET, sheetOf } from "./places";

const EXAMPLES = {
  set: { op: "set", sheet: "Sales", cell: "B4", value: 1250 },
  where: { op: "set", sheet: "Sales", where: { Client: "Acme" }, value: { Status: "Paid" } },
};

/** The rows of a block of values; null for a value that all the cells take. */
function blockIn(value: unknown, { top, bottom, left, right }: Area): unknown[][] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (value.every(Array.isArray)) return value as unknown[][];
  return bottom > top && left === right ? value.map((one: unknown) => [one]) : [value];
}

/** What goes in each column of a row: {"Status": "Paid"}, a list in the order of the columns, or one value for the column named. */
function valuesIn(
  editor: Editor,
  place: Place,
  asked: Asked<"value" | "column">,
): [column: number, value: unknown][] {
  const value = unwrapJson(asked.required("value", EXAMPLES.where));
  if (isFields(value))
    return Object.entries(value).flatMap(([name, one]) =>
      columnsIn(editor, place, asked, name).map((column): [number, unknown] => [column, one]),
    );
  const left = place.region?.area.left ?? 1;
  const list = Array.isArray(value) ? (value as unknown[]) : null;
  const columns = asked.has("column")
    ? columnsIn(editor, place, asked, asked.fields["column"])
    : (list?.map((_, i) => left + i) ?? []);
  if (columns.length === 0 || (list && list.length !== columns.length))
    throw asked.refuse(
      columns.length === 0 ? "say which column" : `${list?.length} values for ${columns.length} columns`,
      { fix: 'value = {"Status": "Paid"}, or column = "Status"', example: EXAMPLES.where },
    );
  return columns.map((column, i) => [column, list ? list[i] : value]);
}

const set = operation({
  names: ["write", "update", "set_cell", "set_cells", "modifier", "ecrire"],
  fields: {
    ...SHEET,
    cell: ["cells", "range", "at", "address", "cellule", "plage"],
    row: ["rows", "ligne", "lignes"],
    column: ["columns", "col", "colonne"],
    value: ["values", "to", "content", "valeur", "valeurs", "formula", "data"],
    where: ["match", "filter", "ou"],
    format: ["number_format"],
  },
  signs: ["cell", "value", "values"],
  run: (editor, asked) => {
    const { fields, where } = asked;
    const format = editor.format(fields["format"], where);
    if (asked.has("where", "row")) {
      const place = sheetOf(editor, asked);
      const rows = rowsOf(editor, place, asked);
      const values = valuesIn(editor, place, asked);
      for (const row of rows)
        for (const [column, value] of values) editor.write(place.entry, row, column, value, where, format);
      const { columns = [], area = { left: 1 } } = place.region ?? {};
      const names = values.map(([column]) => columns[column - area.left] ?? columnName(column));
      return `${rows.length} row(s) of ${place.entry.name}: ${names.join(", ")} set`;
    }
    const value = unwrapJson(fields["value"]);
    const isMap = isFields(value) && !asked.has("cell");
    const given = isMap ? value : unwrapJson(asked.required("cell", EXAMPLES.set));
    if (isFields(given)) {
      for (const [cell, one] of Object.entries(given)) {
        const { entry, area } = cellsAt(editor, cell, asked);
        editor.write(entry, area.top, area.left, one, where, format);
      }
      return `${Object.keys(given).join(", ")} set`;
    }
    const { entry, area } = cellsAt(editor, plainText(given), asked);
    const { top, left } = area;
    const rows = blockIn(value, area);
    // A formula written in several cells reads, in each, what stands beside it.
    const shared = rows === null && isFormula(value) ? editor.formula(value, entry.name, top, where) : null;
    const [height, width] = rows
      ? [rows.length, Math.max(...rows.map((row) => row.length))]
      : [area.bottom - top + 1, area.right - left + 1];
    for (let r = 0; r < height; r++)
      for (let c = 0; c < (rows?.[r]?.length ?? width); c++) {
        const one = rows ? rows[r]?.[c] : shared ? shared.copy(r, c).text : value;
        editor.write(entry, top + r, left + c, one, where, format);
      }
    return `${entry.name}!${areaText({ top, left, bottom: top + height - 1, right: left + width - 1 })} set`;
  },
});

/** How cells look, beside the format of their numbers. */
const LOOK = {
  bold: ["gras"],
  italic: ["italique"],
  wrap: ["wrap_text"],
  size: ["font_size", "taille"],
  color: ["font_color", "text_color", "couleur"],
  fill: ["background", "bg", "fill_color", "fond"],
  align: ["alignment", "alignement"],
} satisfies Aliases;

const ALIGNS = {
  left: ["gauche"],
  center: ["centre", "middle", "milieu"],
  right: ["droite", "droit"],
} satisfies Aliases;

/** The look an operation asks for; a colour that is not understood is said. */
function lookIn(editor: Editor, asked: Asked<keyof typeof LOOK | "format">): CellLook {
  const { fields, where } = asked;
  const colorOf = (name: "color" | "fill"): string | null => {
    const read = readColor(fields[name]);
    if (read === null && asked.has(name) && fields[name] !== "none")
      editor.notes.warn(`${where}: colour '${asked.text(name)}' not understood`);
    return read;
  };
  const code = editor.format(fields["format"], where);
  const [color, fill] = [colorOf("color"), colorOf("fill")];
  const align = asked.has("align") ? choose(fields["align"], ALIGNS, editor.notes, `${where}.align`) : null;
  const size = Number(fields["size"]);
  const isSize = size >= 1 && size <= 409;
  if (asked.has("size") && !isSize)
    editor.notes.warn(`${where}: size '${asked.text("size")}' is not from 1 to 409: it is ignored`);
  const flags = (["bold", "italic", "wrap"] as const).filter((name) => asked.has(name));
  return {
    ...(code ? { code } : {}),
    ...Object.fromEntries(flags.map((name) => [name, flag(fields[name])])),
    ...(isSize ? { size } : {}),
    ...(color ? { color } : {}),
    ...(fill || fields["fill"] === "none" ? { fill } : {}),
    ...(align ? { align } : {}),
  };
}

/** Characters a column shows at most: Excel does not open a file that says more. */
const WIDTH_MOST = 255;

const format = operation({
  names: ["style", "set_format", "mise_en_forme"],
  fields: {
    ...SHEET,
    range: ["cell", "cells", "plage", "at"],
    row: ["rows", "ligne", "lignes"],
    column: ["columns", "col", "colonne"],
    where: ["match", "filter"],
    format: ["number_format", "code"],
    ...LOOK,
    width: ["column_width", "largeur"],
  },
  run: (editor, asked) => {
    const { styles } = editor.book;
    const look = lookIn(editor, asked);
    const isFitted = fold(asked.fields["width"]) === "auto";
    const width = Math.min(WIDTH_MOST, Number(asked.fields["width"]));
    if (Number(asked.fields["width"]) > WIDTH_MOST)
      editor.notes.fix(`${asked.where}: a column is ${WIDTH_MOST} characters wide at most`);
    if (Object.keys(look).length === 0 && !isFitted && !(width > 0))
      throw asked.refuse("no format to apply", {
        fix: "give format, bold, italic, color, fill, align, wrap, size or width",
      });
    const { entry, cells, region, areas } = areasOf(editor, asked);
    if (Object.keys(look).length > 0)
      for (const { top, left, bottom, right } of areas)
        for (let row = top; row <= Math.min(bottom, Math.max(top, cells.rows)); row++)
          for (let column = left; column <= Math.min(right, Math.max(left, cells.columns)); column++)
            cells.restyle(row, column, styles.index(look, cells.styleOf(row, column)));
    if (isFitted || width > 0) {
      const header = region?.part ? region.area.top : null;
      for (const { left, right } of areas)
        for (let c = left; c <= Math.min(right, left + 200); c++)
          setWidth(cells.root, c, isFitted ? fittedWidth(cells, c, header) : width);
      cells.changed = true;
    }
    const said = areas.length > 3 ? `${areas.length} rows` : areas.map((area) => areaText(area)).join(", ");
    return `${entry.name}: ${said} formatted`;
  },
});

export const cellOperations = { set, format };
