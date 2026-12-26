// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/content/chart-cache.ts — the values a chart keeps beside its references: viewers that do not compute show those, so they follow the cells. */
import { cachePoints } from "../../charts/native/common";
import { child, childElements, descendants, removeChildren, textOf, x } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { areaOf, readReference } from "../formulas/address";
import type { Reference } from "../formulas/address";
import type { Scalar } from "../formulas/values";
import type { Workbook } from "../workbook";

/** What the cells of a reference hold now; null when it is not a plain block of a sheet. */
function valuesOf(book: Workbook, reference: string): Scalar[] | null {
  const read = readReference(reference);
  const cells = read?.sheet ? book.cellsOf(read.sheet) : undefined;
  if (!read || !cells) return null;
  const { top, left, bottom, right } = areaOf(read);
  const found: Scalar[] = [];
  for (let row = top; row <= Math.min(bottom, Math.max(top, cells.rows)); row++)
    for (let column = left; column <= Math.min(right, Math.max(left, cells.columns)); column++)
      found.push(cells.value(row, column));
  return found;
}

/** The points of a cache as the cells give them; null when they are already these, or cannot be told. */
function pointsOf(cache: XmlElement, values: readonly Scalar[]): XmlElement[] | null {
  const type = cache.name === "c:numCache" ? "number" : "string";
  // A number shown as a label was written with its format: it stays.
  if (type === "string" && values.some((v) => typeof v === "number")) return null;
  const wanted = values.map((v) => (typeof v === type ? String(v) : null));
  const known = new Map(
    childElements(cache, "c:pt").map((p) => [Number(p.attributes["idx"]), textOf(child(p, "c:v") ?? "")]),
  );
  const count = Number(child(cache, "c:ptCount")?.attributes["val"] ?? 0);
  // The same number may be written "1.2E-2", or differ in its last digits.
  const isNear = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.abs(a);
  const isKept = (text: string | null, before: string | null): boolean =>
    text === before ||
    (type === "number" && text !== null && before !== null && isNear(Number(text), Number(before)));
  const isSame = count === wanted.length && wanted.every((text, i) => isKept(text, known.get(i) ?? null));
  return isSame
    ? null
    : wanted.flatMap((text, idx) => (text === null ? [] : [x("c:pt", { idx }, x("c:v", null, text))]));
}

/** A label alone on the last point of a series stays on the last one when their number changes. */
export function keepLastLabel(series: XmlElement, before: number, now: number): void {
  const labels = childElements(child(series, "c:dLbls"), "c:dLbl");
  const index = labels.length === 1 ? child(labels[0], "c:idx") : undefined;
  if (index && Number(index.attributes["val"]) === before - 1) index.attributes["val"] = String(now - 1);
}

/** Brings one series up to date. */
function refreshSeries(book: Workbook, series: XmlElement): boolean {
  let isChanged = false;
  for (const kind of ["num", "str"])
    for (const reference of descendants(series, `c:${kind}Ref`)) {
      const cache = child(reference, `c:${kind}Cache`);
      const count = child(cache, "c:ptCount");
      const values = cache && valuesOf(book, textOf(child(reference, "c:f") ?? ""));
      const points = values && pointsOf(cache, values);
      if (!points || !count) continue;
      keepLastLabel(series, Number(count.attributes["val"]), values.length);
      count.attributes["val"] = String(values.length);
      cache.children = [...childElements(cache).filter((e) => e.name !== "c:pt"), ...points];
      isChanged = true;
    }
  return isChanged;
}

/** Takes out of a chart the series `isLost` designates; returns their names, and whether none is left. */
function dropSeries(
  root: XmlElement,
  isLost: (reference: string) => boolean,
): { names: string[]; isEmpty: boolean; kept: XmlElement[] } {
  const all = [...descendants(root, "c:ser")];
  const lost = all.filter((series) => {
    const numbers = ["c:val", "c:xVal", "c:yVal", "c:bubbleSize"].flatMap((name) =>
      childElements(series, name),
    );
    return numbers.some((values) => [...descendants(values, "c:f")].some((f) => isLost(textOf(f))));
  });
  for (const plot of descendants(root, "c:plotArea"))
    for (const group of childElements(plot)) removeChildren(group, (e) => lost.includes(e));
  // The entries of a legend are known by their rank among the series.
  const kept = all.filter((series) => !lost.includes(series));
  for (const legend of descendants(root, "c:legend")) {
    const rankOf = (entry: XmlElement): number =>
      kept.indexOf(all[Number(child(entry, "c:idx")?.attributes["val"])] ?? entry);
    removeChildren(legend, (e) => e.name === "c:legendEntry" && rankOf(e) < 0);
    for (const entry of childElements(legend, "c:legendEntry")) {
      const index = child(entry, "c:idx");
      if (index) index.attributes["val"] = String(rankOf(entry));
    }
  }
  const nameOf = (series: XmlElement): string => {
    const name = child(series, "c:tx");
    return textOf([...(name ? descendants(name, "c:v") : [])][0] ?? "") || "a series";
  };
  return { names: [...new Set(lost.map(nameOf))], isEmpty: lost.length > 0 && kept.length === 0, kept };
}

const isGroupLook = ({ name }: XmlElement): boolean => /^xdr:(?:nvGrpSpPr|grpSpPr)$/u.test(name);

/** Takes a chart out of a drawing, with the place it had. */
function removeChart(book: Workbook, drawing: string, chart: string): void {
  const id = book.unlink(drawing, chart);
  const root = book.file.edit(drawing);
  const isPlace = (shape: XmlElement): boolean =>
    [...descendants(shape, "c:chart")].some((e) => e.attributes["r:id"] === id);
  // In a group, the other shapes stay.
  for (const place of [...[...descendants(root, "xdr:grpSp")].reverse(), root])
    removeChildren(
      place,
      (e) => isPlace(e) || (e.name === "xdr:grpSp" && childElements(e).every(isGroupLook)),
    );
  book.file.prune();
}

/** Writes in a series the names whose cells are about to go: its own, and those of its points. */
function freezeNames(book: Workbook, series: XmlElement, isLost: (reference: string) => boolean): boolean {
  let isFrozen = false;
  for (const holder of childElements(series).filter(({ name }) => name === "c:cat" || name === "c:tx")) {
    const [source] = childElements(holder);
    const formula = source ? textOf([...descendants(source, "c:f")][0] ?? "") : "";
    if (!source || !formula || !isLost(formula)) continue;
    const isNumber = source.name === "c:numRef";
    const cache = child(source, isNumber ? "c:numCache" : "c:strCache");
    const values = valuesOf(book, formula) ?? [];
    const known = cache?.children ?? cachePoints(values);
    const name = cache ? [...descendants(cache, "c:v")].map(textOf).join(" ") : String(values[0] ?? "");
    holder.children = [
      holder.name === "c:tx"
        ? x("c:v", null, name)
        : x(isNumber && cache ? "c:numLit" : "c:strLit", null, known),
    ];
    isFrozen = true;
  }
  return isFrozen;
}

/** Readies the charts of a workbook for cells about to go: without the series that showed them, nor the charts left without any, and with the names they gave as texts. */
export function dropLostSeries(
  book: Workbook,
  isLost: (reference: Reference, home: string) => boolean,
): { gone: string[]; isFrozen: boolean } {
  const gone = new Set<string>();
  let isFrozen = false;
  for (const entry of book.sheets) {
    const { drawing, charts } = book.drawn(entry);
    for (const part of charts) {
      const isGone = (text: string): boolean => {
        const reference = readReference(text);
        return reference !== null && isLost(reference, entry.name);
      };
      const { names, isEmpty, kept } = dropSeries(book.file.xml(part), isGone);
      for (const name of names) gone.add(name);
      if (isEmpty && drawing !== undefined) {
        removeChart(book, drawing, part);
        continue;
      }
      const isChanged = kept.map((series) => freezeNames(book, series, isGone)).includes(true);
      isFrozen ||= isChanged;
      if (isChanged || names.length > 0) book.file.edit(part);
    }
  }
  return { gone: [...gone], isFrozen };
}

/** Every chart of the workbook shows what its cells hold now. */
export function refreshCharts(book: Workbook): void {
  const { file } = book;
  for (const { part } of book.charts)
    if ([...descendants(file.xml(part), "c:ser")].map((s) => refreshSeries(book, s)).includes(true))
      file.edit(part);
}
