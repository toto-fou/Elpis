// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/embedded-chart.ts — a chart in a document or a deck: its drawing, and the small workbook behind it that "Edit data" opens. */
import type { OfficePackage } from "../../ooxml/package";
import {
  child,
  childElements,
  descendants,
  removeChildren,
  SHEET_NAMESPACE,
  textOf,
  x,
} from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { areaOf, areaText, columnName, isSameName, readReference, sheetText } from "../formulas/address";
import type { Reference } from "../formulas/address";
import { withPlaces } from "../formulas/number-code";
import { plainText } from "../../input/fields";
import type { Fields } from "../../input/fields";
import { dateCode } from "../../text/quantity";
import { SHEET_TYPE, Workbook } from "../workbook";
import type { Language } from "../../text/language";
import { decimalsOf, extentOf, formatCode, graduationsOf, shareStyle } from "../../text/number";
import type { Chart } from "../../charts/chart";
import { saidBeside } from "../../charts/data";
import { readChart } from "../../charts/read";
import { keepLastLabel } from "./chart-cache";
import { cachePoints } from "../../charts/native/common";
import { thinLabels } from "../../charts/native/plots";
import { chartPart } from "../../charts/part";
import type { ChartLook, ChartSource } from "../../charts/part";
import { rewriteDrawn } from "../../text/drawn";
import type { Change } from "../../text/replace";

export const CHART_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/chart";
export const CHART_TYPE = "application/vnd.openxmlformats-officedocument.drawingml.chart+xml";
const SHEET = "Data";

interface DataColumn {
  header: string;
  cells: readonly (string | number | null)[];
  code: string;
}

/** The columns of a chart: its categories then its series, or the positions and values of each cloud. */
function columnsOf(chart: Chart, language: Language): { columns: DataColumn[]; source: ChartSource } {
  const columns: DataColumn[] = [];
  const add = (header: string, cells: DataColumn["cells"], code = "General"): string => {
    const at = columns.push({ header, cells, code });
    return `${SHEET}!${areaText({ top: 2, bottom: Math.max(2, cells.length + 1), left: at, right: at }, true)}`;
  };
  const numbers = chart.series.flatMap((s) => s.values);
  const code = chart.share
    ? formatCode(shareStyle(numbers, language), language)
    : formatCode({ divisor: 1, decimals: decimalsOf(numbers), before: "", after: "" }, language);
  const categories = chart.categories.length > 0 ? add("", chart.categories) : "";
  const series = chart.series.map((s, i) => {
    const xs = s.xs ? add(chart.axes?.x ?? "x", s.xs) : undefined;
    const values = add(s.name, s.values, chart.days ? (i === 0 ? dateCode(language) : "General") : code);
    const name = `${SHEET}!$${columnName(columns.length)}$1`;
    const sizes = s.sizes ? add(`${s.name} (size)`, s.sizes) : undefined;
    return { name, values, ...(xs ? { xs } : {}), ...(sizes ? { sizes } : {}) };
  });
  return { columns, source: { categories, series } };
}

function dataSheet(columns: readonly DataColumn[], book: Workbook): XmlElement {
  const rows = Math.max(...columns.map((c) => c.cells.length));
  const cell = (
    row: number,
    column: number,
    value: string | number | null,
    style: number,
  ): XmlElement | null =>
    value === null || value === ""
      ? null
      : typeof value === "number"
        ? x("c", { r: columnName(column) + String(row), s: style }, x("v", null, String(value)))
        : x(
            "c",
            { r: columnName(column) + String(row), s: style, t: "inlineStr" },
            x("is", null, x("t", null, value)),
          );
  const header = book.styles.index({ bold: true });
  const styles = columns.map((c) => book.styles.index({ code: c.code }));
  return x("worksheet", { xmlns: SHEET_NAMESPACE }, [
    x("cols", null, x("col", { min: 1, max: columns.length, width: 18, customWidth: 1 })),
    x("sheetData", null, [
      x(
        "row",
        { r: 1 },
        columns.map((c, i) => cell(1, i + 1, c.header, header)),
      ),
      Array.from({ length: rows }, (_, i) =>
        x(
          "row",
          { r: i + 2 },
          columns.map((c, at) => cell(i + 2, at + 1, c.cells[i] ?? null, styles[at] ?? 0)),
        ),
      ),
    ]),
  ]);
}

/** Adds a chart to a file, with the workbook of its numbers; returns its part. */
export async function embedChart(
  file: OfficePackage,
  folder: string,
  chart: Chart,
  look: ChartLook,
): Promise<string> {
  const { columns, source } = columnsOf(chart, look.language);
  const book = Workbook.create(look.theme);
  book.file.set(book.addSheet(SHEET), dataSheet(columns, book), SHEET_TYPE);
  const workbook = file.set(
    file.free(`${folder}embeddings/Microsoft_Excel_Sheet{n}.xlsx`),
    await book.save(),
  );
  const part = file.free(`${folder}charts/chart{n}.xml`);
  const id = file.relate(part, "package", workbook);
  return file.set(part, chartPart(chart, look, { ...source, workbook: id }), CHART_TYPE);
}

/** Rewrites the texts of a chart: its titles, the names it keeps, and the same ones in the workbook behind it. */
export async function rewriteChart(file: OfficePackage, part: string, change: Change): Promise<number> {
  const titles = rewriteDrawn(file.xml(part), change);
  if (titles > 0) file.edit(part);
  let count = 0;
  for (const cache of descendants(file.xml(part), "c:strCache"))
    for (const holder of descendants(cache, "c:v")) {
      const pieces = [{ text: textOf(holder) }];
      const changed = change(pieces);
      if (changed === 0) continue;
      count += changed;
      file.edit(part);
      holder.children = pieces.map((piece) => piece.text);
    }
  const data = count > 0 ? file.first(part, "package") : undefined;
  if (data === undefined) return titles + count;
  const book = Workbook.open(file.data(data));
  for (const sheet of book.sheets) {
    const cells = book.cells(sheet);
    for (const { row, column, cell } of [...cells.all()]) {
      const value = cells.value(row, column);
      if (cell.formula || typeof value !== "string") continue;
      const pieces = [{ text: value }];
      if (change(pieces) > 0) cells.write(row, column, pieces[0]?.text ?? "");
    }
  }
  file.set(data, await book.save());
  return titles + count;
}

/** The cells a series follows, as many as it has values now, along the row or the column they are in. */
function resized(formula: string, count: number): { reference: Reference; formula: string } | null {
  const reference = readReference(formula);
  if (reference === null) return null;
  const { top, left, bottom, right } = areaOf(reference);
  const isRow = right > left && bottom === top;
  const end = isRow ? { bottom, right: left + count - 1 } : { bottom: top + count - 1, right: left };
  const text = areaText({ top, left, ...end }, true);
  return { reference, formula: `${reference.sheet === null ? "" : `${sheetText(reference.sheet)}!`}${text}` };
}

/** The tables of the workbook behind a chart, whose titles and rows are those of its cells now. */
function fitTables(book: Workbook, count: number): void {
  for (const sheet of book.sheets)
    for (const { part, area } of book.tablesOn(sheet.part)) {
      const cells = book.cells(sheet);
      const table = book.file.edit(part);
      const ref = areaText({ ...area, bottom: area.top + Math.max(1, count) });
      for (const one of [table, ...childElements(table, "autoFilter")]) one.attributes["ref"] = ref;
      for (const [i, column] of [...descendants(table, "tableColumn")].entries())
        column.attributes["name"] = plainText(cells.value(area.top, area.left + i)) || `Column${i + 1}`;
    }
}

/** The type of a chart that is there and its target line, as they are asked for. */
export function chartIn(file: OfficePackage, part: string): Fields {
  const [plot] = descendants(file.xml(part), "c:plotArea");
  const [, type] =
    /^c:(bar|line|area|pie|doughnut|scatter|radar)(?:3D)?Chart$/u.exec(
      childElements(plot).find(({ name }) => /Chart$/u.test(name))?.name ?? "",
    ) ?? [];
  const series = [...descendants(file.xml(part), "c:ser")];
  const last = series.at(-1);
  const isDashed = last && [...descendants(child(last, "c:spPr") ?? x("c:spPr"), "a:prstDash")].length > 0;
  const read = isDashed && series.length > 1 ? readChart(file.xml(part)).series.at(-1) : undefined;
  const [level] = read?.values ?? [];
  if (!last || !read || typeof level !== "number" || read.values.some((v) => v !== level)) return { type };
  const isShare = codesOf(last).some((code) => codeIn(code).includes("%"));
  return { type, target: { name: read.name, value: isShare ? `${level * 100}%` : level } };
}

const codesOf = (series: XmlElement): XmlElement[] => [...descendants(series, ["c:formatCode", "c:numFmt"])];
const codeIn = (code: XmlElement): string => code.attributes["formatCode"] ?? textOf(code);

/** Gives a format the decimals its numbers need, those it has at least: 0.55 is not written "1". */
function showDecimals(code: XmlElement, places: number): void {
  const said = code.attributes["formatCode"];
  const shown = withPlaces(said ?? textOf(code), (own) => Math.max(places, own));
  if (said === undefined) code.children = [shown];
  else code.attributes["formatCode"] = shown;
}

/** Leaves the labels of a stack out of the segments that are now too thin for one, as in a new chart. */
function relabel(plot: XmlElement | undefined, olds: readonly XmlElement[], chart: Chart): void {
  for (const group of childElements(plot)) {
    const grouping = child(group, "c:grouping")?.attributes["val"] ?? "";
    if (!/stacked/iu.test(grouping)) continue;
    const stacked = { ...chart, stack: grouping === "percentStacked" ? "percent" : "stacked" } as const;
    for (const one of childElements(group, "c:ser")) {
      const labels = child(one, "c:dLbls");
      if (!labels || child(labels, "c:dLblPos")?.attributes["val"] !== "ctr") continue;
      removeChildren(labels, (e) => e.name === "c:dLbl" && child(e, "c:delete") !== undefined);
      const rankIn = (label: XmlElement): string | undefined => child(label, "c:idx")?.attributes["val"];
      const own = new Set(childElements(labels, "c:dLbl").map(rankIn));
      const thin = thinLabels(stacked, chart.series[olds.indexOf(one)]?.values ?? []);
      labels.children.unshift(...thin.filter((label) => !own.has(rankIn(label))));
    }
  }
}

/** The power of a thousand a format shortens its numbers by. */
const scaleIn = (code: string): number => /[0#](,+)(?![,0#])/u.exec(code)?.[1]?.length ?? 0;
/** The units a format code writes, in quotes, with their locale or alone; "M€" is `unit` where numbers are shortened. */
const unitsIn = (code: string, unit: string): string[] =>
  [...code.replaceAll("\u00a0", " ").matchAll(/"([^"]*)"|\[\$([^\]-]*)[^\]]*\]|([€$£¥%])/gu)]
    .map(([, quoted, placed, alone]) => (quoted ?? placed ?? alone ?? "").trim())
    .map((said) => (scaleIn(code) > 0 && said.endsWith(unit) ? unit : said));

/** What a chart says of the unit of its numbers, `line` being the one beside it: this one, another one, or nothing. */
export function unitSaid(
  file: OfficePackage,
  part: string,
  unit: string,
  line: string,
  language: Language,
): "same" | "other" | "none" {
  const root = file.xml(part);
  const [title] = descendants(root, "c:title");
  const lines = [line, title ? textOf(title) : ""];
  const said = [
    ...lines.map((text) => saidBeside(text, language).unit),
    ...codesOf(root).flatMap((code) => unitsIn(codeIn(code), unit)),
  ].filter(Boolean);
  if (said.length > 0) return said.includes(unit) ? "same" : "other";
  // "Sales in k€" names it among other words.
  return lines.some((text) => text.split(/[\s()[\],;:]+/u).includes(unit)) ? "same" : "none";
}

/** Applies a change to what a part shows of others, its charts and its diagrams; returns how many places it changed. */
export async function rewriteShown(file: OfficePackage, part: string, change: Change): Promise<number> {
  let count = 0;
  for (const { kind, target } of file.relations(part)) {
    if (kind === "chart") count += await rewriteChart(file, target, change);
    if (kind !== "diagramData" && kind !== "diagramDrawing") continue;
    const changed = rewriteDrawn(file.xml(target), change);
    if (changed > 0) file.edit(target);
    // The drawing of a diagram is a copy of its words.
    if (kind === "diagramData") count += changed;
  }
  return count;
}

/** Puts other values in a chart that is there, and in the workbook behind it; its look stays. False when it has no place for them. */
export async function fillChart(file: OfficePackage, part: string, chart: Chart): Promise<boolean> {
  const [plot] = descendants(file.xml(part), "c:plotArea");
  const olds = plot ? [...descendants(plot, "c:ser")] : [];
  const isPlain = olds.every((one) => child(one, "c:val") && !child(one, "c:xVal"));
  if (chart.kind === "scatter" || olds.length !== chart.series.length || !isPlain) return false;
  const codes = olds.flatMap(codesOf);
  const isShare = codes.some((code) => codeIn(code).includes("%"));
  if (isShare !== (chart.share ?? false)) return false;
  const values = chart.series.flatMap((one) => one.values.map((n) => (n && isShare ? n * 100 : n)));
  const [least, most] = extentOf(values);
  const scale = Math.max(0, ...codes.map((code) => scaleIn(codeIn(code))));
  if (scale > 0 && Math.max(-least, most) < 1000 ** scale) return false;
  for (const code of codes) showDecimals(code, decimalsOf(values));
  for (const axis of plot ? descendants(plot, "c:valAx") : [])
    for (const code of childElements(axis, "c:numFmt")) showDecimals(code, graduationsOf(values));
  relabel(plot, olds, chart);
  const data = file.first(part, "package");
  const book = data === undefined ? undefined : Workbook.open(file.data(data));
  const write = (holder: XmlElement | undefined, values: readonly (string | number | null)[]): void => {
    const source = childElements(holder)[0];
    if (!holder || !source) return;
    const isText = values.some((value) => typeof value === "string");
    const [code] = descendants(source, "c:formatCode");
    const cells = resized(textOf(child(source, "c:f") ?? x("c:f")), values.length);
    const cache = [isText ? null : (code ?? null), ...cachePoints(values)];
    if (cells === null && holder.name === "c:tx") {
      holder.children = [x("c:v", null, String(values[0] ?? ""))];
      return;
    }
    if (cells === null) {
      holder.children = [x(isText ? "c:strLit" : "c:numLit", null, cache)];
      return;
    }
    const { reference, formula } = cells;
    const kind = isText ? "str" : "num";
    holder.children = [x(`c:${kind}Ref`, null, x("c:f", null, formula), x(`c:${kind}Cache`, null, cache))];
    const sheet = book?.sheets.find(
      ({ name }) => reference.sheet === null || isSameName(name, reference.sheet),
    );
    if (!book || !sheet) return;
    const { top, bottom, left, right } = areaOf(reference);
    const own = book.cells(sheet);
    const isRow = right > left && bottom === top;
    const known = isRow ? right - left + 1 : bottom - top + 1;
    for (let i = 0; i < Math.max(known, values.length); i++)
      own.write(isRow ? top : top + i, isRow ? left + i : left, values[i] ?? null);
  };
  file.edit(part);
  for (const [i, one] of olds.entries()) {
    const { name = "", values = [] } = chart.series[i] ?? {};
    const known = [...descendants(child(one, "c:val") ?? one, "c:ptCount")][0]?.attributes["val"];
    keepLastLabel(one, Number(known), values.length);
    write(child(one, "c:cat"), chart.categories);
    write(child(one, "c:val"), values);
    if (name) write(child(one, "c:tx"), [name]);
  }
  if (book && data !== undefined) {
    fitTables(book, chart.categories.length);
    file.set(data, await book.save());
  }
  return true;
}
