// SPDX-License-Identifier: MIT
/** packages/office/test/context.ts — a workspace for the tests: a few charts, one picture, the files given, and a drawing library that draws two marks. */
import type { Context, Plotter } from "../src/input/context";
import type { Fields } from "../src/input/fields";

export const NOW = new Date("2026-12-24T10:00:00Z");
export const BAR = "a1b2c3d4e5f0";
export const FLOWS = "a1b2c3d4e5f1";
export const FIGURES = "a1b2c3d4e5f2";
export const TABLE = "a1b2c3d4e5f3";
/** A chart the drawing library fails on. */
export const BROKEN = "a1b2c3d4e5f4";

const CHARTS: Readonly<Record<string, Fields>> = {
  [BAR]: {
    title: { text: "Revenue" },
    xAxis: { type: "category", data: ["Q1", "Q2", "Q3"] },
    yAxis: { type: "value" },
    series: [
      { type: "bar", name: "2025", data: [10, 12, 9] },
      { type: "bar", name: "2026", data: [11, 15, 14] },
    ],
    _elpis: { kind: "bar", unit: "k€" },
  },
  [FLOWS]: { title: { text: "Flows" }, series: [{ type: "sankey" }], _elpis: { kind: "sankey" } },
  [BROKEN]: { title: { text: "Broken" }, series: [{ type: "tree" }], _elpis: { kind: "tree" } },
  [FIGURES]: {
    title: { text: "Key figures" },
    _elpis: {
      kind: "kpi",
      render: "kpi",
      kpi: [
        { label: "Revenue", value: "5 457 k€", delta: "+11,5 %", sign: "up" },
        { label: "Delay", value: "53 days", delta: "+4", sign: "down" },
      ],
    },
  },
  [TABLE]: {
    title: { text: "Team" },
    _elpis: {
      kind: "table",
      render: "table",
      table: {
        columns: ["Name", "Days"],
        rows: [
          ["Ann", 12],
          ["Bob", 7],
        ],
      },
    },
  },
};
/** A dot of the smallest PNG. */
const DOT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
/** Draws two marks and a name in the colours it is given. */
const plot: Plotter = ({ option, tokens }) => {
  if (option === CHARTS[BROKEN]) return { error: "no root" };
  const [first = "", second = ""] = tokens["palette"] as string[];
  const svg = `<svg width="200" height="100"><rect width="200" height="100" fill="none"/>
    <path d="M0 0h20v60h-20Z" fill="${first}"/><path d="M0 0h20v60h-20Z" transform="translate(160 20)" fill="${second}"/>
    <text x="30" y="30" dominant-baseline="central" style="font-size:12px" fill="${String(tokens["ink"])}">Salon</text></svg>`;
  return { svg };
};

export const contextOf = (files: Readonly<Record<string, Uint8Array>> = {}): Context => ({
  now: NOW,
  plain: true,
  chart: (id) => CHARTS[id],
  picture: (path) =>
    Promise.resolve(
      path === "site.png" ? { bytes: DOT, extension: "png", width: 400, height: 300 } : "is not found",
    ),
  plot,
  file: (path) => Promise.resolve(files[path] ?? new Uint8Array()),
});

/** What a call gives back, with what was understood and what to know. */
export interface Made {
  bytes: Uint8Array;
  answer: Fields;
  fixes: string[];
  warnings: string[];
}
