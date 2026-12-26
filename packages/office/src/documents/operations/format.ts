// SPDX-License-Identifier: MIT
/** packages/office/src/documents/operations/format.ts — how blocks that are there stand on the page: their style, their alignment, what they stay with, the columns and the rows of a table, the size of a figure. */
import { choose, flag, isEmpty, nearest, plainText, spread, unwrapJson } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { child, childElements, descendants, ensure, put, removeChildren, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { lengthOf } from "../../text/markdown";
import { scaleDrawing } from "../content/figure";
import { cellsOf, columnsOf, rowsOf } from "../content/numbered";
import type { Block } from "../content/numbered";
import { CELL_ORDER, PARAGRAPH_ORDER, propertiesOf, twips, valueOf } from "../design/look";
import { held, pageOf, textWidth } from "../document";
import { operation } from "./editor";
import type { Editor } from "./editor";

const names = (list: string): string[] => list.split(" ");
const FIELDS = {
  block: names("blocks table p paragraph index number"),
  style: names("style_name"),
  align: names("alignment aligner justify"),
  new_page: names("page_break_before page_break saut_de_page"),
  keep_next: names("keep_with_next garder_avec_suivant"),
  keep_together: names("keep_lines no_split cant_split"),
  space_before: names("before spacing_before"),
  space_after: names("after spacing_after"),
  widths: names("col_widths column_widths columns largeurs"),
  row_height: names("height row_height_cm hauteur"),
  width: names("size largeur"),
} as const;
type Field = keyof typeof FIELDS;
const EXAMPLE = { op: "format", block: 12, widths: [20, 50, 30], row_height: "1.3cm" };
const ALIGNS = {
  left: ["gauche", "start"],
  center: ["centre", "centered", "middle"],
  right: ["droite", "end"],
  both: ["justify", "justified", "justifie"],
} as const;
const TABLE_ORDER = names(
  "w:tblStyle w:tblpPr w:tblOverlap w:bidiVisual w:tblStyleRowBandSize w:tblStyleColBandSize w:tblW w:jc w:tblCellSpacing w:tblInd w:tblBorders w:shd w:tblLayout w:tblCellMar w:tblLook",
);
const ROW_ORDER = names(
  "w:cnfStyle w:gridBefore w:gridAfter w:wBefore w:wAfter w:cantSplit w:trHeight w:tblHeader w:jc",
);

const toggled = (paragraph: XmlElement, name: string, isOn: boolean): void => {
  put(propertiesOf(paragraph), x(name, isOn ? null : { "w:val": "0" }), PARAGRAPH_ORDER);
};

/** Gives the columns of a table shares of its width, whatever cells are joined. */
function setWidths(table: XmlElement, shares: readonly number[], width: number): void {
  const whole = shares.reduce((sum, share) => sum + share, 0);
  const columns = shares.map((share) => twips((share * width) / whole));
  const grid = child(table, "w:tblGrid");
  if (grid) grid.children = columns.map((w) => x("w:gridCol", { "w:w": w }));
  const properties = propertiesOf(table, "w:tblPr");
  put(properties, x("w:tblW", { "w:w": twips(width), "w:type": "dxa" }), TABLE_ORDER);
  put(properties, x("w:tblLayout", { "w:type": "fixed" }), TABLE_ORDER);
  for (const row of rowsOf(table))
    for (const [at, cell] of columnsOf(row)) {
      const about = propertiesOf(cell, "w:tcPr");
      const span = Number(valueOf(about, "w:gridSpan") ?? 1);
      const own = columns.slice(at, at + span).reduce((sum, w) => sum + w, 0);
      put(about, x("w:tcW", { "w:w": own, "w:type": "dxa" }), CELL_ORDER);
    }
}

/** Keeps a table on one page: no row is cut, and each stays with the next. */
function keepRows(table: XmlElement, isKept: boolean): void {
  const rows = rowsOf(table);
  for (const [r, row] of rows.entries()) {
    const about = propertiesOf(row, "w:trPr");
    if (isKept) put(about, x("w:cantSplit"), ROW_ORDER);
    else removeChildren(about, ({ name }) => name === "w:cantSplit");
    for (const cell of cellsOf(row))
      for (const { element } of held(cell, "w:p"))
        toggled(element, "w:keepNext", isKept && r < rows.length - 1);
  }
}

/** Makes the figure of a paragraph as wide as asked, in its proportions. */
function resizeFigure(paragraph: XmlElement, width: number): boolean {
  const drawings = [...descendants(paragraph, ["wp:inline", "wp:anchor"])];
  for (const drawing of drawings) scaleDrawing(drawing, () => width);
  return drawings.length > 0;
}

/** The style a name says, as the document calls it. */
function styleNamed({ document: { styles } }: Editor, asked: Asked<Field>, isTable: boolean): string {
  const said = asked.text("style").trim();
  const kind = isTable ? "table" : "paragraph";
  const all = styles.all().filter((style) => (style.attributes["w:type"] ?? "paragraph") === kind);
  const by = new Map(all.map((style) => [(valueOf(style, "w:name") ?? "").toLowerCase(), style]));
  const wanted = said.toLowerCase().replace(/^(?:titre|überschrift|título)\s*(\d)$/u, "heading $1");
  const own = all.find((style) => style.attributes["w:styleId"] === said);
  const style = own ?? by.get(wanted) ?? by.get(nearest(wanted, [...by.keys()]) ?? "");
  if (style) return style.attributes["w:styleId"] ?? said;
  throw asked.refuse(`the document has no ${kind} style '${said}'`, {
    fix: `its styles: ${[...by.keys()].slice(0, 40).join(", ")}`,
  });
}

/** A length asked for, in points: a number alone is in the unit of its field. */
const lengthIn = (given: unknown, unit: "cm" | "pt"): number | undefined => {
  const text = plainText(given).trim();
  return lengthOf(/^[\d.,]+$/u.test(text) ? text + unit : text);
};

function formatTable(editor: Editor, asked: Asked<Field>, { number }: Block, table: XmlElement): void {
  const { fields } = asked;
  const about = propertiesOf(table, "w:tblPr");
  if (asked.has("style"))
    put(about, x("w:tblStyle", { "w:val": styleNamed(editor, asked, true) }), TABLE_ORDER);
  const full = textWidth(pageOf(editor.document.section));
  const width = lengthOf(asked.text("width"), full);
  const shares = [unwrapJson(fields["widths"])].flat().map((one) => Number.parseFloat(plainText(one)));
  const rows = rowsOf(table);
  const ends = rows.flatMap((row) =>
    [...columnsOf(row)].map(([at, cell]) => at + Number(valueOf(cell, "w:tcPr", "w:gridSpan") ?? 1)),
  );
  const count = Math.max(0, ...ends);
  if (asked.has("widths")) {
    if (shares.length !== count || !shares.every((share) => share > 0))
      throw asked.refuse(`table ${number} has ${count} columns: give as many widths`, { example: EXAMPLE });
    setWidths(table, shares, Math.min(full, width ?? full));
  } else if (width !== undefined) {
    const columns = childElements(child(table, "w:tblGrid"), "w:gridCol");
    setWidths(
      table,
      columns.map((column) => Number(column.attributes["w:w"] ?? 1)),
      Math.min(full, width),
    );
  }
  const height = lengthIn(fields["row_height"], "cm");
  if (asked.has("row_height") && height === undefined)
    throw asked.refuse(`'${asked.text("row_height")}' is not a height`, { example: EXAMPLE });
  if (height !== undefined)
    for (const row of rows.length > 1 ? rows.slice(1) : rows) {
      put(
        propertiesOf(row, "w:trPr"),
        x("w:trHeight", { "w:val": twips(height), "w:hRule": "atLeast" }),
        ROW_ORDER,
      );
      for (const cell of cellsOf(row))
        put(propertiesOf(cell, "w:tcPr"), x("w:vAlign", { "w:val": "center" }), CELL_ORDER);
    }
  if (fields["keep_together"] !== undefined) keepRows(table, flag(fields["keep_together"]));
}

function formatParagraph(
  editor: Editor,
  asked: Asked<Field>,
  { number }: Block,
  paragraph: XmlElement,
): void {
  const { fields } = asked;
  const properties = propertiesOf(paragraph);
  if (asked.has("style"))
    put(properties, x("w:pStyle", { "w:val": styleNamed(editor, asked, false) }), PARAGRAPH_ORDER);
  for (const [field, name] of [
    ["keep_next", "w:keepNext"],
    ["keep_together", "w:keepLines"],
  ] as const)
    if (fields[field] !== undefined) toggled(paragraph, name, flag(fields[field]));
  for (const [field, side] of [
    ["space_before", "w:before"],
    ["space_after", "w:after"],
  ] as const) {
    if (!asked.has(field)) continue;
    const points = /^0\D*$/u.test(asked.text(field)) ? 0 : lengthIn(fields[field], "pt");
    if (points === undefined)
      throw asked.refuse(`'${asked.text(field)}' is not a number of points`, { example: EXAMPLE });
    ensure(properties, "w:spacing", PARAGRAPH_ORDER).attributes[side] = String(twips(points));
  }
  if (!asked.has("width")) return;
  const full = textWidth(pageOf(editor.document.section));
  const width = lengthOf(asked.text("width"), full);
  if (width === undefined || !resizeFigure(paragraph, Math.min(full, width)))
    throw asked.refuse(`block ${number} holds no figure to give a width such as '60%' or '12cm'`, {
      example: EXAMPLE,
    });
}

const format = operation({
  names: names("style formatting format_block format_table layout_block set_style resize mise_en_forme"),
  fields: FIELDS,
  signs: ["widths", "keep_next", "keep_together", "new_page", "row_height"],
  run: (editor, asked) => {
    const given = (Object.keys(FIELDS) as Field[]).filter(
      (name) => name !== "block" && !isEmpty(asked.fields[name]),
    );
    if (given.length === 0) throw asked.refuse("nothing to change", { example: EXAMPLE });
    const blocks = spread(asked.required("block", EXAMPLE)).map((one) => editor.block(one, asked));
    const align = choose(asked.fields["align"], ALIGNS, editor.notes, `${asked.where}.align`);
    for (const block of blocks) {
      const elements = block.elements.flatMap((element) =>
        element.name === "w:sdt" ? [...held(element, "w:p", "w:tbl")].map((e) => e.element) : [element],
      );
      const [first] = elements;
      for (const element of elements) {
        const isTable = element.name === "w:tbl";
        const unfit = given.filter((name) =>
          isTable ? /^(?:new_page|keep_next|space_)/u.test(name) : name === "widths" || name === "row_height",
        );
        if (unfit.length > 0)
          throw asked.refuse(
            `${unfit.join(", ")} cannot be given to block ${block.number}, a ${isTable ? "table: give it to the paragraph beside it" : "paragraph"}`,
          );
        const holder = isTable ? propertiesOf(element, "w:tblPr") : propertiesOf(element);
        const side = isTable && align === "both" ? "left" : align;
        if (side) put(holder, x("w:jc", { "w:val": side }), isTable ? TABLE_ORDER : PARAGRAPH_ORDER);
        (isTable ? formatTable : formatParagraph)(editor, asked, block, element);
      }
      if (first && asked.fields["new_page"] !== undefined)
        toggled(first, "w:pageBreakBefore", flag(asked.fields["new_page"]));
    }
    return `${given.join(", ")} set on block(s) ${blocks.map(({ number }) => number).join(", ")}`;
  },
});

export const formatOperations = { format };
