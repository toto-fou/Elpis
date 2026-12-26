// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/operations/sheets.ts — changes to the sheets of a workbook: one added, renamed or deleted with the formulas that read it, a chart drawn on one. */
import type { Asked } from "../../input/operations";
import { flag, isFields, plainText, unwrapJson } from "../../input/fields";
import { childElements } from "../../ooxml/xml";
import { momentSerial } from "../../text/number";
import { placeOf } from "../cells/region";
import { mapFormulas } from "../moves/map-formulas";
import { addSheets, readSheetRequests } from "../content/add";
import { CHART_FIELDS, chartOfTable } from "../content/chart";
import { CHART_ROWS, drawingOf, placeChart } from "../content/drawing";
import { SHEET_FIELDS, sheetName } from "../content/plan";
import { cellName, columnName, isSameName } from "../formulas/address";
import type { Reference } from "../formulas/address";
import { operation } from "./editor";
import type { Editor } from "./editor";
import { cellsAt, SHEET, withData } from "./places";
import type { Data } from "./places";

const addSheet = operation({
  names: ["new_sheet", "create_sheet", "ajouter_feuille"],
  fields: SHEET_FIELDS,
  run: async (editor, { fields }) => {
    const { book, theme, language, notes, context, blocks } = editor;
    const given = unwrapJson(fields["name"]);
    const sheets = await readSheetRequests([isFields(given) ? given : fields], context, notes);
    addSheets(sheets, { book, theme, language, notes, now: momentSerial(context.now), blocks });
    const added = book.sheets.at(-1);
    if (added) editor.touched.add(added.part);
    return `sheet ${added?.name ?? ""} added`;
  },
});

/** The sheet a reference names, or the two ends of "Jan:Dec!B2". */
const endsOf = ({ sheet }: Reference): string[] => sheet?.split(":") ?? [];
const reads = (reference: Reference, name: string): boolean =>
  endsOf(reference).some((end) => isSameName(end, name));

const renameSheet = operation({
  names: ["renommer_feuille"],
  fields: { ...SHEET, name: ["to", "new_name", "title", "nom"] },
  run: ({ book, notes, touched }, asked) => {
    const entry = book.sheet(asked.required("sheet"));
    const others = new Set(book.sheets.filter((s) => s.part !== entry.part).map((s) => s.name.toLowerCase()));
    const name = sheetName(plainText(asked.required("name")), others, notes, entry.name);
    mapFormulas(book, (reference) =>
      reads(reference, entry.name)
        ? {
            ...reference,
            sheet: endsOf(reference)
              .map((end) => (isSameName(end, entry.name) ? name : end))
              .join(":"),
          }
        : reference,
    );
    book.rename(entry, name);
    touched.add(entry.part);
    return `sheet ${entry.name} renamed ${name}`;
  },
});

const deleteSheet = operation({
  names: ["remove_sheet", "supprimer_feuille"],
  fields: { ...SHEET, force: ["forcer"] },
  run: ({ book, touched }, asked) => {
    const entry = book.sheet(asked.required("sheet"));
    if (book.sheets.filter((s) => !s.hidden && s.part !== entry.part).length === 0)
      throw asked.refuse("a workbook keeps at least one visible sheet", { fix: "add another one first" });
    const tables = book.tablesOn(entry.part).map((t) => t.name);
    const readers = new Set<string>();
    const isForced = flag(asked.fields["force"]);
    const isRead = (home: string): boolean => {
      if (home === entry.name) return false;
      readers.add(home || "a name or a pivot table");
      return isForced;
    };
    mapFormulas(
      book,
      (r, home) => (reads(r, entry.name) && isRead(home) ? null : r),
      (text, home) => (tables.some((t) => text.startsWith(`${t}[`)) && isRead(home) ? "#REF!" : text),
    );
    if (readers.size > 0 && !isForced)
      throw asked.refuse(`formulas of ${[...readers].join(", ")} read sheet '${entry.name}'`, {
        fix: "change them first, or force=true to leave #REF! in their place",
      });
    book.removeSheet(entry);
    touched.delete(entry.part);
    return `sheet ${entry.name} deleted`;
  },
});

/** The cells of a range as a table, their first row being the names of its columns. */
function rangeOf(editor: Editor, range: string, asked: Asked<"sheet">): Data {
  const { entry, area: whole } = cellsAt(editor, range, asked);
  const cells = editor.open(entry);
  // "A:B" goes down to the last row that is used.
  const area = {
    ...whole,
    bottom: Math.min(whole.bottom, cells.rows),
    right: Math.min(whole.right, cells.columns),
  };
  if (area.bottom <= area.top || area.right <= area.left)
    throw asked.refuse(`'${range}' is not a table`, {
      fix: "give a range with a row of titles, a column of names and one of numbers at least: 'J6:K12'",
    });
  const columns = Array.from({ length: area.right - area.left + 1 }, (_, i) => {
    const column = area.left + i;
    return plainText(cells.shown(area.top, column)) || columnName(column);
  });
  return {
    entry,
    cells,
    region: { name: range, sheet: entry.name, part: null, area, columns, totals: false },
  };
}

const addChart = operation({
  names: ["chart", "insert_chart", "graphique"],
  fields: {
    ...CHART_FIELDS,
    sheet: ["feuille", "onglet"],
    from: ["data", "source", "table"],
    range: ["cells", "plage", "data_range"],
    at: ["cell", "position", "place"],
  },
  run: (editor, asked) => {
    const { book, theme, language, notes } = editor;
    const { sheet, from, range, at, ...request } = asked.fields;
    const data = asked.has("range")
      ? rangeOf(editor, plainText(range), asked)
      : withData(placeOf(book, asked.has("from") ? from : sheet), asked);
    const entry = asked.has("sheet") ? placeOf(book, sheet).entry : data.entry;
    const { region, cells: source } = data;
    editor.isComputed(data, region.columns);
    const cells = editor.open(entry);
    const values = { value: source.value.bind(source), code: source.codeOf.bind(source) };
    const drawn = chartOfTable(request, region, values, language, notes);
    const drawing = drawingOf(book.file, entry.part);
    cells.linkDrawing(drawing.id);
    const isBeside = entry.name === region.sheet;
    const below = childElements(book.file.xml(drawing.part)).length * (CHART_ROWS + 1);
    const { top, left } = asked.has("at")
      ? cellsAt(editor, plainText(at), asked).area
      : {
          top: (isBeside ? region.area.top : cells.rows + 2) + below,
          left: isBeside ? cells.columns + 2 : 1,
        };
    placeChart(book.file, drawing.part, drawn, { row: top, column: left }, theme, language);
    return `chart added to ${entry.name} at ${cellName(top, left)}`;
  },
});

export const sheetOperations = {
  add_sheet: addSheet,
  rename_sheet: renameSheet,
  delete_sheet: deleteSheet,
  add_chart: addChart,
};
