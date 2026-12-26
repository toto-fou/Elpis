// SPDX-License-Identifier: MIT
/** packages/office/src/slides/operations/shapes.ts — changes to what a slide shows: a text, a table or one of its cells, a chart or a picture put in the place of another. */
import { position } from "../../design/box";
import type { Box } from "../../design/box";
import { EMU } from "../../design/paint";
import { chartIn, fillChart, unitSaid } from "../../sheets/content/embedded-chart";
import { isChartData, readChartData, saidBeside } from "../../charts/data";
import { chartId } from "../../input/context";
import { fold, isEmpty, plainText, wholeNumber } from "../../input/fields";
import type { Asked } from "../../input/operations";
import { child, childElements, descendants, path, removeChildren, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { readGrid } from "../../text/grid";
import type { Content } from "../content/forms";
import { Page, TOO_MUCH } from "../content/page";
import type { Workshop } from "../content/page";
import { readFigureRef } from "../content/request";
import { cellLines, linesOf, setRows, setText, shrink, sizeOf, tableHeight } from "../content/rewriting";
import { describeShape, tableOf } from "../content/shapes";
import type { Shape } from "../content/shapes";
import { shapeText } from "../deck";
import type { SlideEntry } from "../deck";
import { boxOf, INSETS, placeholderOf, roomOf } from "../design/layouts";
import type { Place } from "../design/layouts";
import { operation, textIn } from "./editor";
import type { Editor } from "./editor";
import { SLIDE } from "./slides";

const EXAMPLES = {
  text: { op: "set", slide: 2, shape: 2, text: ["First point", "  Detail", "Second point"] },
  cell: { op: "set", slide: 3, shape: 2, row: 2, column: 1, text: "12 %" },
};

/** The least room for a chart, in points. */
const CHART_LEAST = 72;
/** The least height of a line, in points. */
const LINE_LEAST = 12;
/** A shape by its number, or by what it is when the slide has one of that kind. */
function shapeOf(editor: Editor, slide: SlideEntry, asked: Asked<"slide" | "shape" | "rows" | "row">): Shape {
  const shown = editor.shapesIn(slide).map((shape) => {
    const { kind = "text" } = describeShape(editor.file, slide.part, shape, true) ?? {};
    return { shape, kind: plainText(kind) };
  });
  const isRows = !asked.has("shape") && asked.has("rows", "row");
  const given = isRows ? "table" : asked.required("shape", EXAMPLES.text);
  const number = wholeNumber(given);
  const found = shown.filter(({ shape, kind }) => shape.number === number || kind === fold(given));
  const [only] = found;
  if (only && found.length === 1) return only.shape;
  throw asked.refuse(
    `slide ${asked.text("slide")} has ${only ? "several shapes" : "no shape"} '${plainText(given)}'`,
    {
      code: "bad_index",
      fix: `its shapes: ${shown.map(({ shape, kind }) => `${shape.number} ${kind}`).join(", ") || "none"}`,
    },
  );
}

/** The place of the layout a shape fills. */
function placeOf({ deck }: Editor, slide: SlideEntry, { element, place }: Shape): Place | undefined {
  if (place === undefined) return undefined;
  const { idx } = placeholderOf(element) ?? {};
  const places = deck.layoutOf(slide)?.places ?? [];
  return (
    places.find((p) => idx !== undefined && p.idx === idx) ?? places.find((p) => (p.type || "obj") === place)
  );
}

/** What holds an element of a slide. */
const parentOf = (root: XmlElement, element: XmlElement): XmlElement | undefined =>
  [...descendants(root, ["p:spTree", "p:grpSp", "mc:AlternateContent", "mc:Choice"])].find((e) =>
    e.children.includes(element),
  );

/** What draws in the place of a shape: it refuses what a new slide would leave as a grey frame. */
function strict({ shop, context }: Editor, asked: Asked<never>): Workshop {
  return {
    ...shop,
    context: {
      picture: async (name) => {
        const found = await context.picture(name);
        if (typeof found !== "string") return found;
        throw asked.refuse(`picture '${name}' ${found}`, {
          fix: "give the path of a picture in the sandbox",
        });
      },
      plot: (task) => {
        const drawn = context.plot(task);
        if ("svg" in drawn) return drawn;
        throw asked.refuse(`this chart cannot be drawn (${drawn.error})`, { fix: "give another chart" });
      },
    },
  };
}

/** The line above a shape that says what it shows. */
const captionOver = (parent: XmlElement | undefined, box: Box): XmlElement | undefined =>
  childElements(parent, "p:sp").find((other) => {
    const above = boxOf(other);
    const isOwn = child(other, "p:txBody") && [...descendants(other, "p:ph")].length === 0;
    if (!above || !isOwn || above.height > 40 || Math.abs(above.x - box.x) > 2) return false;
    return Math.abs(above.y + above.height - box.y) <= 12;
  });

/** Puts a chart or a picture where a shape was; the line above that said what it showed goes with it. */
async function exchange(
  editor: Editor,
  slide: SlideEntry,
  shape: Shape,
  content: Content,
  asked: Asked<"slide">,
): Promise<void> {
  const { deck } = editor;
  const what = `shape ${shape.number} of slide ${asked.text("slide")}`;
  const root = deck.file.edit(slide.part);
  const place = placeOf(editor, slide, shape);
  const box = boxOf(shape.element) ?? (place && roomOf(place));
  const layout = deck.layoutOf(slide) ?? deck.layouts[0];
  let { element } = shape;
  let parent = parentOf(root, element);
  // A shape written twice, for new programs and for old ones, goes with both of its forms.
  if (parent?.name === "mc:Choice" && childElements(parent).length === 1) {
    element = parentOf(root, parent) ?? element;
    parent = parentOf(root, element);
  }
  if (!box || !layout || !parent)
    throw asked.refuse(`${what} does not say where it stands: nothing can take its place`, {
      fix: "take another shape, or add a slide with this content",
    });
  const caption = captionOver(parent, box);
  const top = boxOf(caption)?.y ?? box.y;
  if (content.form !== "picture" && Math.min(box.width, box.height + box.y - top) < CHART_LEAST)
    throw asked.refuse(`${what} is too small for a chart`, {
      fix: "take a larger shape, or add a slide with this chart",
    });
  const ids = [...descendants(root, "p:cNvPr")].map((e) => Number(e.attributes["id"] ?? 0));
  const page = new Page(strict(editor, asked), layout, deck.titleOf(slide), slide.part, Math.max(1, ...ids));
  await page.draw(content, { ...box, y: top, height: box.height + box.y - top });
  parent.children.splice(parent.children.indexOf(element), 1, ...page.canvas.shapes);
  removeChildren(parent, (e) => e === caption);
  editor.forget(slide, caption);
  Object.assign(shape, { element: page.canvas.shapes.at(-1), place: undefined });
  if (page.isOver) editor.notes.warn(`${what}: ${TOO_MUCH}`);
  deck.dropUnused(slide);
}

/** Where the coloured shape behind a text ends, when the text starts in it: under it, the text would not read. */
function panelEnd({ file }: Editor, slide: SlideEntry, element: XmlElement, frame: Box): number {
  const shapes = [...descendants(file.xml(slide.part), "p:sp")];
  const ends = shapes.slice(0, Math.max(0, shapes.indexOf(element))).flatMap((shape) => {
    const box = boxOf(shape);
    if (!box || !child(child(shape, "p:spPr"), "a:solidFill")) return [];
    const isBehind =
      box.x <= frame.x + 1 &&
      box.x + box.width >= frame.x + frame.width - 1 &&
      box.y <= frame.y + 1 &&
      box.y + box.height >= frame.y + LINE_LEAST;
    return isBehind ? [box.y + box.height] : [];
  });
  return ends.at(-1) ?? Infinity;
}

type Size = Pick<Box, "width" | "height">;
/** The room a text needs in its shape, margins included, as it is measured; null when the shape does not follow its text. */
function textRoom(editor: Editor, slide: SlideEntry, shape: Shape): Size | null {
  const body = child(shape.element, "p:txBody");
  const look = child(body, "a:bodyPr");
  const box = boxOf(shape.element);
  const { wrap, vert = "horz", numCol = 1, ...margins } = look?.attributes ?? {};
  if (!body || !box || !child(look, "a:spAutoFit") || vert !== "horz") return null;
  const [left = 0, top = 0, right = 0, bottom = 0] = ["lIns", "tIns", "rIns", "bIns"].map((name, i) =>
    margins[name] === undefined ? INSETS[i] : Number(margins[name]) / EMU,
  );
  const isFree = wrap === "none";
  const columns = Number(numCol);
  const width = isFree ? Infinity : (box.width - left - right) / columns;
  const text = sizeOf(body, width, editor.shop.theme, placeOf(editor, slide, shape));
  return {
    width: isFree ? text.width + left + right : box.width,
    height: text.height / columns + top + bottom,
  };
}

/** Makes a shape follow its text, which needed `before` and needs `now`; false when it then leaves the slide, or covers what stands under it. */
function follow(
  editor: Editor,
  slide: SlideEntry,
  { element }: Shape,
  { before, now }: { before: Size; now: Size },
): boolean {
  const box = boxOf(element);
  const body = child(element, "p:txBody");
  if (!box || !body) return true;
  // A box larger than its text keeps that room, and none is smaller than its text, whose lines may be higher than they are measured.
  const fitted = (side: keyof Size, spare = 1): number => {
    const [own, needed] = [box[side], now[side]];
    const followed = own + needed - before[side];
    if (followed <= own) return Math.min(own, Math.max(followed, needed));
    return needed > own ? Math.max(needed, Math.min(followed, needed * spare)) : own;
  };
  const size = { width: fitted("width"), height: fitted("height", 1.3) };
  if (size.width === box.width && size.height === box.height) return true;
  const { anchor } = child(body, "a:bodyPr")?.attributes ?? {};
  const [{ attributes: { algn } } = x("a:pPr")] = descendants(body, "a:pPr");
  const [aside, above] = [{ ctr: 0.5, r: 1 }[algn ?? ""] ?? 0, { ctr: 0.5, b: 1 }[anchor ?? ""] ?? 0];
  const grown = {
    ...size,
    x: box.x - (size.width - box.width) * aside,
    y: box.y - (size.height - box.height) * above,
  };
  const frame = child(child(element, "p:spPr"), "a:xfrm");
  const { children } = position("a:xfrm", grown);
  if (frame) frame.children = children;
  const { deck, file } = editor;
  const isLarger = size.width > box.width || size.height > box.height;
  // In a group, places are those of the group.
  if (!isLarger || !path(file.xml(slide.part), "p:cSld", "p:spTree")?.children.includes(element)) return true;
  const [width, height] = deck.size;
  const [end, foot] = [grown.x + grown.width, grown.y + grown.height];
  const isCovering = editor.shapesIn(slide).some((other) => {
    const under = boxOf(other.element);
    if (!under || under.y < box.y + box.height - 1 || under.y > foot - 1) return false;
    return under.x < end && under.x + under.width > grown.x;
  });
  return end <= width + 1 && foot <= height + 1 && !isCovering;
}

/** Shrinks a text that no longer holds in its shape, or makes the shape follow it from the room it took; false when that is not enough. */
function refit(editor: Editor, slide: SlideEntry, shape: Shape, before: Size | null): boolean {
  const now = before && textRoom(editor, slide, shape);
  if (now) return follow(editor, slide, shape, { before, now });
  const place = placeOf(editor, slide, shape);
  const own = boxOf(shape.element);
  const frame = place ? roomOf({ ...place, box: own ?? place.box }) : own;
  const body = child(shape.element, "p:txBody");
  if (!frame || !body) return true;
  if (child(child(body, "a:bodyPr"), "a:spAutoFit")) return true;
  const height = Math.min(frame.height, panelEnd(editor, slide, shape.element, frame) - frame.y);
  return shrink(body, { ...frame, height }, editor.shop.theme, { place, isTitle: shape.place === "title" });
}

/** Rewrites one cell of a table. */
function setCell(
  editor: Editor,
  slide: SlideEntry,
  table: XmlElement,
  asked: Asked<"row" | "column" | "text">,
): void {
  const at = (name: "row" | "column"): number => wholeNumber(asked.required(name, EXAMPLES.cell)) ?? 0;
  const [row, column] = [at("row"), at("column")];
  const rows = childElements(table, "a:tr");
  const body = child(childElements(rows[row - 1], "a:tc")[column - 1], "a:txBody");
  if (body === undefined)
    throw asked.refuse(`the table has no cell at row ${row}, column ${column}`, {
      code: "bad_index",
      fix: `rows go from 1 to ${rows.length}, the header included; or give 'rows' to rewrite the whole table`,
    });
  const text = textIn(asked, "text", EXAMPLES.cell);
  const isCovered = (r: number, c: number, side: "hMerge" | "vMerge"): boolean =>
    ["1", "true"].includes(childElements(rows[r - 1], "a:tc")[c - 1]?.attributes[side] ?? "");
  let [top, left] = [row, column];
  while (isCovered(top, left, "hMerge")) left -= 1;
  while (isCovered(top, left, "vMerge")) top -= 1;
  if (top !== row || left !== column)
    throw asked.refuse(`the cell at row ${row}, column ${column} is merged into another one`, {
      code: "bad_index",
      fix: `write at row ${top}, column ${left}`,
    });
  setText(body, cellLines(text), editor.writerIn(slide));
}

/** Rewrites a table. */
function setTable(editor: Editor, slide: SlideEntry, table: XmlElement, asked: Asked<"rows">): void {
  const { headers, rows } = readGrid(asked.fields["rows"], editor.language, asked.where, editor.notes);
  setRows(table, headers.length > 0 ? [headers, ...rows] : rows, editor.writerIn(slide));
}

const set = operation({
  names: ["set_text", "rewrite", "update", "edit", "modifier", "set_shape_text", "change", "set_cell"],
  fields: {
    slide: SLIDE,
    shape: ["shape_index", "forme", "shape_id", "element", "box"],
    text: ["new_text", "value", "texte", "content", "bullets"],
    rows: ["table", "lignes", "cells"],
    row: ["ligne"],
    column: ["col", "colonne"],
    chart: ["graph", "graphique", "figure"],
    image: ["picture", "photo", "path"],
  },
  signs: ["shape", "shape_index"],
  run: async (editor, asked) => {
    const { fields } = asked;
    const { file, language, notes, context } = editor;
    const slide = editor.slide(asked.required("slide", EXAMPLES.text), asked);
    const contents = (["text", "rows", "chart", "image"] as const).filter((name) => asked.has(name));
    if (contents.length > 1 || (asked.has("rows") && asked.has("row", "column")))
      throw asked.refuse("one operation changes one thing", {
        fix: "give 'text', 'rows', 'chart' or 'image' alone; for one cell, 'row', 'column' and 'text'",
        example: EXAMPLES.cell,
      });
    const shape = shapeOf(editor, slide, asked);
    const what = `slide ${asked.text("slide")}, shape ${shape.number}`;
    if (asked.has("chart", "image")) {
      const picture = asked.text("image");
      const values = fields["chart"];
      const [holder] = descendants(shape.element, "c:chart");
      const part = file.related(slide.part, holder?.attributes["r:id"]);
      const [root, box] = [file.xml(slide.part), boxOf(shape.element)];
      const above = box && captionOver(parentOf(root, shape.element), box);
      const line = above ? shapeText(above) : "";
      const { title, unit } = saidBeside(line, language);
      const beside = part ? { ...chartIn(file, part), unit } : {};
      const read =
        !picture && isChartData(values)
          ? readChartData(values, language, notes, `${what}: chart`, beside)
          : null;
      const said = read?.unit && part ? unitSaid(file, part, read.unit, line, language) : "same";
      const isSilent = said === "none" && !editor.shop.isOurs;
      // The look of a chart stays when only its values are given, in the unit it says.
      const isFilled = read && part && !read.isTyped && !read.title && (said === "same" || isSilent);
      if (isFilled && (await fillChart(file, part, read.chart))) {
        if (isSilent) notes.warn(`${what}: nothing beside the chart says its unit, '${read.unit}'`);
        return `${what}: values of the chart changed`;
      }
      const content = picture
        ? ({ form: "picture", path: picture, caption: "" } as const)
        : read
          ? ({ form: "chart", chart: { ...read.chart, title: read.title || title } } as const)
          : readFigureRef(chartId(values), { language, notes, chart: context.chart });
      await exchange(editor, slide, shape, content, asked);
      return `${what}: ${picture ? "picture" : "chart"} replaced`;
    }
    file.edit(slide.part);
    const table = tableOf(shape);
    const body = child(shape.element, "p:txBody");
    if (table) {
      if (isEmpty(fields["rows"])) setCell(editor, slide, table, asked);
      else setTable(editor, slide, table, asked);
      const bottom = (boxOf(shape.element)?.y ?? 0) + tableHeight(table, editor.shop.theme);
      if (bottom > editor.deck.size[1])
        notes.warn(`${what}: the table goes below the slide, shorten it or split it`);
    } else if (body) {
      const lines = linesOf(asked.required("text", EXAMPLES.text), notes);
      if (lines.length === 0) throw asked.refuse("'text' holds no words", { example: EXAMPLES.text });
      const before = textRoom(editor, slide, shape);
      setText(body, lines, editor.writerIn(slide));
      if (!refit(editor, slide, shape, before)) notes.warn(`${what}: ${TOO_MUCH}`);
    } else
      throw asked.refuse(`${what} holds no text`, {
        fix: "give 'chart' or 'image' to replace it, or take a shape of kind text, title or table",
      });
    return `${what} rewritten`;
  },
});

export const shapeOperations = { set };
