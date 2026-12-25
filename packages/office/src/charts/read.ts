// SPDX-License-Identifier: MIT
/** packages/office/src/charts/read.ts — what a chart of a file shows, from the values it keeps beside the workbook behind it. */
import { child, childElements, descendants, path, textOf } from "../ooxml/xml";
import type { XmlElement } from "../ooxml/xml";

/** Values read of one series. */
const POINTS_MOST = 40;

interface ChartContent {
  /** "bar", "line", "bar+line"… */
  type: string;
  title: string;
  categories: string[];
  /** A point without a value is null. */
  series: { name: string; values: (number | null)[] }[];
}

/** The points kept of a series or of its names, each at its place; of names on several levels, the closest to the points. */
function pointsIn(holder: XmlElement | undefined): (string | null)[] {
  const points: (string | null)[] = [];
  for (const point of holder ? descendants(holder, "c:pt") : []) {
    const at = Number(point.attributes["idx"]);
    if (at >= 0 && at < POINTS_MOST) points[at] ??= textOf(child(point, "c:v") ?? point);
  }
  return Array.from(points, (point) => point ?? null);
}
/** The words of a title or of the name of a series, written there or taken from a cell. */
const wordsOf = (holder: XmlElement | undefined): string =>
  [...(holder ? descendants(holder, ["a:t", "c:v"]) : [])].map(textOf).join("");

export function readChart(root: XmlElement): ChartContent {
  const [plot] = descendants(root, "c:plotArea");
  const kinds = childElements(plot).filter((e) => /Chart$/u.test(e.name));
  const series = kinds.flatMap((e) => childElements(e, "c:ser"));
  return {
    type: [...new Set(kinds.map((e) => e.name.slice(2, -5)))].join("+"),
    title: wordsOf(path(root, "c:chart", "c:title")),
    categories: pointsIn(child(series[0], "c:cat")).map((name) => name ?? ""),
    series: series.map((one) => ({
      name: wordsOf(child(one, "c:tx")),
      values: pointsIn(child(one, "c:val") ?? child(one, "c:yVal")).map((value) =>
        value === null || Number.isNaN(Number(value)) ? null : Number(value),
      ),
    })),
  };
}
