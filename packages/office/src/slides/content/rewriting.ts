// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/rewriting.ts — new words in the shapes of a slide: each line takes the look of its level, each cell that of the one it replaces. */
import { unwrapJson } from "../../input/fields";
import type { Notes } from "../../input/fields";
import { child, childElements, descendants, path, put, removeChildren, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { inlineRuns } from "../../text/inline";
import { textWidth } from "../../text/measure";
import { readQuantity } from "../../text/quantity";
import type { Box } from "../../design/box";
import { EMU } from "../../design/paint";
import type { Theme } from "../../design/theme";
import type { Place } from "../design/layouts";
import { brokenRun, faceOf, heightOf, marksOf, SYMBOLS } from "../drawing/text";
import type { Paragraph, TextWriter } from "../drawing/text";
import type { Point } from "./forms";
import { readPoints } from "./points";

/** Order of the look of a run. */
const RUN_ORDER =
  "ln noFill solidFill gradFill blipFill pattFill grpFill effectLst effectDag highlight uLnTx uLn uFillTx uFill latin ea cs sym hlinkClick hlinkMouseOver rtl extLst"
    .split(" ")
    .map((name) => `a:${name}`);

/** Lines as given: a text, a list of texts, or points in any form a new slide takes. */
export const linesOf = (given: unknown, notes: Notes): Point[] =>
  readPoints([unwrapJson(given)].flat(), notes, 0, true);

/** The runs of a paragraph: those that say something, else all. */
function runsOf(paragraph: XmlElement | undefined): XmlElement[] {
  const all = childElements(paragraph).filter(({ name }) => ["a:r", "a:fld"].includes(name));
  const said = all.filter((run) => textOf(run).trim());
  return said.length > 0 ? said : all;
}

/** The look the new words of a paragraph take: that of most of the old ones; what only some were stays with them, and so do a stroke and a mark. */
function lookOf(paragraph: XmlElement | undefined): XmlElement {
  const olds = runsOf(paragraph);
  const [longest] = olds.toSorted((one, other) => textOf(other).length - textOf(one).length);
  const looks = olds.map((run) => child(run, "a:rPr")?.attributes ?? {});
  // An empty paragraph says how what is typed in it will look.
  const worn = child(longest, "a:rPr") ?? (longest ? undefined : child(paragraph, "a:endParaRPr"));
  const { strike: _, baseline: __, ...look } = worn?.attributes ?? {};
  for (const name of ["b", "i", "u"]) if (looks.some((one) => one[name] !== look[name])) delete look[name];
  const dress = childElements(worn).filter(
    ({ name, attributes }) => !/^a:h(?:link|ighlight)/u.test(name) && attributes["typeface"] !== SYMBOLS,
  );
  return x("a:rPr", look, dress);
}

/** Rewrites a text: each line takes the look of the first paragraph of its level. */
export function setText(body: XmlElement, lines: readonly Point[], writer: TextWriter): void {
  const models = childElements(body, "a:p");
  const levelOf = (p: XmlElement): number => Number(child(p, "a:pPr")?.attributes["lvl"] ?? 0);
  const paragraphs = lines.map(({ runs, level }) => {
    const model = models.find((p) => levelOf(p) === level) ?? models[0];
    const properties = child(model, "a:pPr");
    const attributes = { ...properties?.attributes };
    if (model && levelOf(model) !== level) for (const name of ["marL", "indent"]) delete attributes[name];
    if (level > 0) attributes["lvl"] = String(level);
    else delete attributes["lvl"];
    const worn = lookOf(model);
    const { b, i, ...rest } = worn.attributes;
    const kept = childElements(worn);
    const isPlain = runs.every((run) => !run.bold && !run.italic);
    return x("a:p", null, [
      properties || level > 0 ? x("a:pPr", attributes, properties?.children) : null,
      runs.flatMap((run) => {
        const marks = isPlain
          ? { b: b ?? null, i: i ?? null }
          : { b: run.bold ? 1 : null, i: run.italic ? 1 : null };
        if (!run.text) return [];
        const own = faceOf(run, writer);
        const dressed = [...kept.filter((e) => own.every(({ name }) => name !== e.name)), ...own].sort(
          (one, other) => RUN_ORDER.indexOf(one.name) - RUN_ORDER.indexOf(other.name),
        );
        return brokenRun(run.text, x("a:rPr", { ...rest, ...marks, ...marksOf(run) }, dressed));
      }),
      child(model, "a:endParaRPr"),
    ]);
  });
  removeChildren(body, ({ name }) => name === "a:p");
  body.children.push(...paragraphs);
}

/** Order of the look of a body of text. */
const BODY_ORDER = ["a:prstTxWarp", "a:normAutofit", "a:scene3d", "a:sp3d", "a:flatTx", "a:extLst"];

/** The smallest size read from a seat, in points. */
const LEGIBLE = 9;

/** The space a paragraph asks for on one side, in points; undefined when it says nothing of it. */
function spaceOf(properties: XmlElement | undefined, side: string, size: number): number | undefined {
  const [asked] = childElements(child(properties, side));
  const value = Number(asked?.attributes["val"] ?? 0);
  return asked && (asked.name === "a:spcPct" ? (size * value) / 100_000 : value / 100);
}

/** The paragraphs of a text already there, as they are measured: `airy` ones have space between them. */
function paragraphsIn(
  body: XmlElement | undefined,
  isAiry: boolean,
  place?: Place,
): (Paragraph & { size: number })[] {
  return childElements(body, "a:p").map((p) => {
    const properties = child(p, "a:pPr");
    const level = Number(properties?.attributes["lvl"] ?? 0);
    const own = path(body, "a:lstStyle", `a:lvl${level + 1}pPr`, "a:defRPr")?.attributes["sz"];
    const usual = own === undefined ? (place?.levels[level]?.size ?? 18) : Number(own) / 100;
    const runs = runsOf(p).map((run) => child(run, "a:rPr"));
    const looks = runs.length > 0 ? runs : [child(p, "a:endParaRPr")];
    const size = Math.max(...looks.map((look) => Number(look?.attributes["sz"] ?? usual * 100) / 100));
    const text = childElements(p)
      .map((e) => (e.name === "a:br" ? "\n" : textOf(e)))
      .join("");
    const indent = place?.levels[level]?.indent ?? 0;
    const [above, under] = ["a:spcBef", "a:spcAft"].map((side) => spaceOf(properties, side, size));
    const before =
      above === undefined && under === undefined ? (isAiry ? size * 0.4 : 0) : (above ?? 0) + (under ?? 0);
    return { runs: [{ text }], size, before, indent };
  });
}

/** How far apart the lines of a text are, 1 for those that touch. */
const spacingOf = (body: XmlElement): number =>
  Math.max(
    1,
    ...[...descendants(body, "a:lnSpc")]
      .flatMap((e) => childElements(e, "a:spcPct"))
      .map((e) => Number(e.attributes["val"] ?? 0) / 100_000),
  );

/** Height of the text of a shape in a width, and the width of its longest line, in points. */
export function sizeOf(
  body: XmlElement,
  width: number,
  theme: Theme,
  place?: Place,
): { width: number; height: number } {
  const paragraphs = paragraphsIn(body, false, place);
  const lines = paragraphs.flatMap(({ runs: [run], size }) =>
    (run?.text ?? "").split("\n").map((line) => textWidth(line, { size, font: theme.bodyFont })),
  );
  return { width: Math.max(0, ...lines), height: spacingOf(body) * heightOf(paragraphs, width, theme) };
}

/** Height of a table as it is drawn: a row is as high as the text of its cells needs, at least. */
export function tableHeight(table: XmlElement, theme: Theme): number {
  const points = (value: string | number | undefined): number => Number(value ?? 0) / EMU;
  const widths = childElements(child(table, "a:tblGrid"), "a:gridCol").map((c) => points(c.attributes["w"]));
  const heights = childElements(table, "a:tr").map((row) => {
    const needs = childElements(row, "a:tc").map((cell, c) => {
      const { gridSpan = 1, rowSpan, hMerge, vMerge } = cell.attributes;
      if (rowSpan ?? hMerge ?? vMerge) return 0;
      const {
        marL = 91_440,
        marR = 91_440,
        marT = 45_720,
        marB = 45_720,
      } = child(cell, "a:tcPr")?.attributes ?? {};
      const width = widths.slice(c, c + Number(gridSpan)).reduce((sum, one) => sum + one, 0);
      const text = paragraphsIn(child(cell, "a:txBody"), false);
      return heightOf(text, width - points(marL) - points(marR), theme) + points(marT) + points(marB);
    });
    return Math.max(points(row.attributes["h"]), ...needs);
  });
  return heights.reduce((sum, one) => sum + one, 0);
}

/** Shrinks a text to what its frame holds; false when it is then too small to read, or still too much. */
export function shrink(
  body: XmlElement,
  frame: Box,
  theme: Theme,
  { place, isTitle }: { place?: Place | undefined; isTitle: boolean },
): boolean {
  const look = child(body, "a:bodyPr");
  if (!look) return true;
  const paragraphs = paragraphsIn(body, !isTitle, place);
  const airy = spacingOf(body);
  // A number stays on one line.
  const widest = paragraphs
    .filter(({ runs: [run] }) => readQuantity(run?.text ?? "", "") !== null)
    .reduce(
      (most, { runs: [run], size }) =>
        Math.max(most, textWidth(run?.text ?? "", { size, bold: true, font: theme.headingFont })),
      0,
    );
  const at = (share: number): number =>
    airy *
    heightOf(
      paragraphs.map((p) => ({ ...p, size: p.size * share })),
      frame.width,
      theme,
    );
  removeChildren(look, (e) => /Autofit$/u.test(e.name));
  const share = [1, 0.9, 0.8, 0.7, 0.625, 0.55, 0.475, 0.4].find(
    (s) => at(s) <= frame.height + 2 && widest * s <= frame.width + 1,
  );
  put(
    look,
    x("a:normAutofit", share === 1 ? null : { fontScale: Math.round((share ?? 0.4) * 100_000) }),
    BODY_ORDER,
  );
  const least = Math.min(...paragraphs.map(({ size }) => size)) * (share ?? 0);
  return share === 1 || least >= LEGIBLE;
}

/** The lines of a cell, each a paragraph. */
export const cellLines = (text: string): Point[] =>
  text.split("\n").map((line) => ({ runs: inlineRuns(line), level: 0 }));

/** Rewrites a table: its rows keep their look, a new one takes that of the row before the last. */
export function setRows(table: XmlElement, rows: readonly (readonly string[])[], writer: TextWriter): void {
  const known = childElements(table, "a:tr");
  const columns = Math.max(...rows.map((row) => row.length));
  const extra = known[Math.max(0, known.length - 2)] ?? known[0];
  const written = rows.map((texts, r) => {
    const isLast = r === rows.length - 1;
    const model = (isLast && rows.length !== known.length ? known.at(-1) : (known[r] ?? extra)) ?? known[0];
    const cells = childElements(model, "a:tc");
    return x(
      "a:tr",
      { ...model?.attributes },
      Array.from({ length: columns }, (_, c) => {
        const cell = cells[c] ?? cells.at(-1);
        const {
          gridSpan: _span,
          hMerge: _merged,
          rowSpan: _rows,
          vMerge: _under,
          ...attributes
        } = cell?.attributes ?? {};
        const body = x("a:txBody", null, child(cell, "a:txBody")?.children);
        setText(body, cellLines(texts[c] ?? ""), writer);
        const others = childElements(cell).filter(({ name }) => name !== "a:txBody");
        return x("a:tc", attributes, body, others);
      }),
    );
  });
  const grid = child(table, "a:tblGrid");
  const widths = childElements(grid, "a:gridCol").map((c) => Number(c.attributes["w"] ?? 0));
  if (grid && widths.length !== columns) {
    const width = widths.reduce((a, b) => a + b, 0);
    const kept = Array.from({ length: columns }, (_, c) => widths[c] ?? width / columns);
    const scale = width / kept.reduce((a, b) => a + b, 0);
    grid.children = kept.map((w) => x("a:gridCol", { w: Math.round(w * scale) }));
  }
  removeChildren(table, ({ name }) => name === "a:tr");
  table.children.push(...written);
}
