// SPDX-License-Identifier: MIT
/** packages/office/src/charts/native/colors.ts — the colour of each series of a chart: by its role, faded when it is an earlier year or a target, else the next of the design. */
import type { Hex } from "../../design/color";
import type { Theme } from "../../design/theme";
import type { Chart, ChartSeries } from "../chart";
import { isData } from "./common";

const YEAR = /\b(?:19|20)\d{2}\b/u;
/** Names of what the figures are held against. */
const BENCHMARK =
  /budget|objecti[fv]|target|\bplan\b|pr[ée]vu|pr[ée]vision|forecast|benchmark|r[ée]f[ée]rence|\bn ?- ?1\b|pr[ée]c[ée]dent|previous|last year/iu;

/** The series to keep in the background: earlier years fade behind the last one, a target is grey. */
function fadedOf({ series, stack }: Chart, theme: Theme): Map<ChartSeries, Hex> {
  const data = stack ? [] : series.filter(isData);
  const years = data.map(({ name }) => Number(YEAR.exec(name)?.[0] ?? 0));
  const order = [...years].sort((a, b) => a - b);
  if (data.length >= 2 && data.length <= 4 && !years.includes(0) && new Set(years).size === data.length) {
    const tints = theme.past.slice(data.length === 2 ? 1 : 4 - data.length);
    return new Map(
      data.flatMap((s, i) => {
        const tint = tints[order.indexOf(years[i] ?? 0)];
        return tint && years[i] !== order.at(-1) ? [[s, tint]] : [];
      }),
    );
  }
  const targets = data.filter(({ name }) => BENCHMARK.test(name));
  return new Map(targets.length === 1 && data.length >= 2 ? targets.map((s) => [s, theme.quiet]) : []);
}

/** The data colour at a rank, the first ones again after the last. */
export const dataColor = ({ series, accent }: Theme, rank: number): Hex =>
  series[rank % series.length] ?? accent;

/** Colour of each series: a role has its own, the others take the data colours in order. */
export function colorsOf(chart: Chart, theme: Theme): Hex[] {
  const faded = fadedOf(chart, theme);
  const { positive, negative, inkSoft: reference } = theme;
  const own: Partial<Record<string, Hex>> = { positive, negative, reference, total: dataColor(theme, 0) };
  let next = 0;
  return chart.series.map(
    (series) => faded.get(series) ?? own[series.role ?? "data"] ?? dataColor(theme, next++),
  );
}
