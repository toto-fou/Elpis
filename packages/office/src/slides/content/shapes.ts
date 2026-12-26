// SPDX-License-Identifier: MIT
/** packages/office/src/slides/content/shapes.ts — what a slide holds, shape after shape, whatever the groups they are in: the numbers given here are those an edit takes. */
import { readChart } from "../../charts/read";
import type { Fields } from "../../input/fields";
import type { OfficePackage } from "../../ooxml/package";
import { child, childElements, descendants, path, textOf } from "../../ooxml/xml";
import type { XmlElement } from "../../ooxml/xml";
import { fieldsIn } from "../../text/replace";
import { shapeText } from "../deck";
import type { Deck } from "../deck";
import { isTitle, placeholderOf } from "../design/layouts";
import { tableTexts } from "../drawing/table";

export interface Shape {
  /** Its rank on the slide, from 1. */
  number: number;
  element: XmlElement;
  /** Type of the place it fills; undefined for a shape of its own. */
  place: string | undefined;
}

/** A chart drawn as shapes is one thing: its marks and its words are not to be read or rewritten one by one. */
const isDrawing = (group: XmlElement): boolean => {
  const { name = "", descr } = child(childElements(group)[0], "p:cNvPr")?.attributes ?? {};
  return /^Chart \d+$/u.test(name) && Boolean(descr);
};

/** The shapes of a slide, in the order they are drawn. */
export function shapesOf(slide: XmlElement): Shape[] {
  const found: Shape[] = [];
  const visit = (parent: XmlElement | undefined): void => {
    for (const element of childElements(parent)) {
      if (element.name === "p:grpSp" && !isDrawing(element)) visit(element);
      else if (element.name === "mc:AlternateContent") visit(child(element, "mc:Choice"));
      else if (/^p:(?:sp|grpSp|pic|graphicFrame|cxnSp|contentPart)$/u.test(element.name)) {
        const place = placeholderOf(element);
        found.push({ number: found.length + 1, element, place: place && (place["type"] ?? "obj") });
      }
    }
  };
  visit(path(slide, "p:cSld", "p:spTree"));
  return found;
}

/** The names of the fields a deck still has to fill, in the order they are read. */
export const fieldsLeft = ({ slides, file }: Deck): string[] => [
  ...new Set(
    slides.flatMap(({ part }) =>
      [...descendants(file.xml(part), "a:p")].flatMap((paragraph) => fieldsIn(textOf(paragraph))),
    ),
  ),
];

/** What a frame shows: a table, a chart, a diagram. */
const shownIn = ({ element }: Shape): XmlElement | undefined =>
  childElements(path(element, "a:graphic", "a:graphicData"))[0];

/** The table a shape shows. */
export const tableOf = ({ element }: Shape): XmlElement | undefined =>
  path(element, "a:graphic", "a:graphicData", "a:tbl");

/** The part of the chart a shape shows. */
function chartOf(file: OfficePackage, slide: string, shape: Shape): string | undefined {
  const data = shownIn(shape);
  return data?.name === "c:chart" || data?.name === "cx:chart"
    ? file.related(slide, data.attributes["r:id"])
    : undefined;
}

/** How much of a text and of a table is shown: some of it on all the slides, all of it on one. */
const BRIEF = { text: 300, rows: 4, cell: 120 };
const FULL = { text: Infinity, rows: Infinity, cell: Infinity };
/** The spaces that keep a number or a sign on its line are read as plain ones. */
const cut = (text: string, most: number): string => {
  const plain = text.replace(/[\u00a0\u202f]/gu, " ").trim();
  return plain.length > most ? `${plain.slice(0, most)}…` : plain;
};

/** What a shape shows, as a model reads it; null for what is only there for the eye. */
export function describeShape(
  file: OfficePackage,
  slide: string,
  shape: Shape,
  brief: boolean,
): Fields | null {
  const { element, place } = shape;
  const { text: most, rows: rowsMost, cell: cellMost } = brief ? BRIEF : FULL;
  if (["sldNum", "ftr", "dt", "hdr"].includes(place ?? "")) return null;
  const { name = "", descr = "" } = child(childElements(element)[0], "p:cNvPr")?.attributes ?? {};
  if (isTitle(place)) return { kind: "title" };
  const table = tableOf(shape);
  if (table) {
    const rows = tableTexts(table, (cell) => cut(shapeText(cell), cellMost));
    return {
      kind: "table",
      rows: rows.slice(0, rowsMost),
      ...(rows.length > rowsMost ? { rows_total: rows.length } : {}),
    };
  }
  const chart = chartOf(file, slide, shape);
  if (chart) {
    const { title, ...shown } = readChart(file.xml(chart));
    const about = {
      kind: "chart",
      ...(shown.type ? { type: shown.type } : {}),
      ...(title ? { text: title } : {}),
    };
    return brief
      ? { ...about, series: shown.series.map(({ name }) => name) }
      : { ...about, categories: shown.categories, series: shown.series };
  }
  if (element.name === "p:grpSp") return { kind: "drawing", text: cut(descr, most) };
  if (element.name === "p:pic") return { kind: "picture", text: cut(descr || name, most) };
  const data = shownIn(shape);
  if (data?.name === "dgm:relIds") {
    const part = file.related(slide, data.attributes["r:dm"]);
    const words = part ? [...descendants(file.xml(part), "a:t")].map(textOf).filter(Boolean) : [];
    return { kind: "diagram", text: cut(words.join("\n"), most) };
  }
  if (data) return { kind: "object", text: cut(descr || name, most) };
  const text = cut(shapeText(element), most);
  return text ? { kind: place === "subTitle" ? "subtitle" : "text", text } : null;
}
