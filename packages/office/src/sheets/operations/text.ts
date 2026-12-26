// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/operations/text.ts — changes to the words of a whole workbook: those shared with a document and a deck, kept to one sheet if asked, and cells filled with real numbers and dates. */
import { flag, fold, plainText } from "../../input/fields";
import { fillFields, textOperations as shared, valuesIn } from "../../text/operations";
import { fieldAlone, readPattern } from "../../text/replace";
import type { Change } from "../../text/replace";
import { cellName } from "../formulas/address";
import { operation } from "./editor";
import { SHEET } from "./places";

const replace = operation({
  ...shared.replace,
  fields: { ...SHEET, ...shared.replace.fields },
  run: async (editor, asked) => {
    const { book, file, notes, context, beyond } = editor;
    const entries = asked.has("sheet") ? [book.sheet(asked.fields["sheet"])] : book.sheets;
    const target = { file, notes, context, beyond };
    const rewrite = (change: Change): number => editor.rewrite(change, entries);
    const done = await shared.replace.run({ ...target, rewrite }, asked);
    const find = asked.text("find");
    const isPattern = flag(asked.fields["regex"]);
    const pattern = isPattern
      ? readPattern(find, !flag(asked.fields["match_case"], true), asked.where)
      : null;
    const holds = (text: string): boolean => (pattern ? text.search(pattern) >= 0 : text.includes(find));
    // A number is written with digits: the others need not be shown to know.
    const isNumber = isPattern || /\d/u.test(find);
    const others = entries.flatMap((entry) => {
      const cells = book.cells(entry);
      return [...cells.all()].flatMap(({ row, column, cell }) => {
        const isHeld = cell.formula
          ? holds(cell.formula.text)
          : isNumber &&
            typeof cells.value(row, column) === "number" &&
            holds(plainText(cells.shown(row, column)));
        return isHeld ? [`${entry.name}!${cellName(row, column)}`] : [];
      });
    });
    if (others.length > 0)
      notes.warn(
        `${asked.where}: ${others.length} cell(s) of numbers or formulas hold '${find}' too, from ${others[0] ?? ""}: ${beyond}`,
      );
    return done;
  },
});

/** Fills the fields; a cell that holds nothing else takes its value as if it was typed there. */
const fill = operation({
  ...shared.fill,
  run: (editor, asked) => {
    const { book } = editor;
    const values = new Map(
      Object.entries(valuesIn(asked)).map(([name, value]) => [fold(name), { name, value }]),
    );
    const done = new Set<string>();
    for (const entry of book.sheets) {
      const cells = book.cells(entry);
      for (const { row, column, cell } of [...cells.all()]) {
        const text = cell.formula ? null : cells.value(row, column);
        const field = typeof text === "string" ? fieldAlone(text) : null;
        const found = field === null ? undefined : values.get(fold(field));
        if (!found) continue;
        editor.write(entry, row, column, found.value, asked.where);
        done.add(found.name);
      }
    }
    return fillFields(editor, asked, done);
  },
});

export const textOperations = { ...shared, replace, fill };
