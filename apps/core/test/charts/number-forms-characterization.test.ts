// SPDX-License-Identifier: MIT
/** apps/core/test/charts/number-forms-characterization.test.ts — how the chart engine writes numbers into options, cache files and labels, folds chart types, recognizes chart references and repeated calls: one `form → outcome` table per reader. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { nomSur, refsGraphiques } from "../../src/charts/incrustation";
import { reinitialiserRefus, runChart, saveChartConfig } from "../../src/charts/moteur/index";
import { resolveKind } from "../../src/charts/moteur/normalise";
import { decodeJson } from "./vecteurs-moteur";

/** JSON text with every character outside printable ASCII written as an escape, so the tables stay readable. */
function ascii(v: unknown): string {
  return (JSON.stringify(v) ?? "undefined").replace(
    /[^\x20-\x7e]/gu,
    (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

function table(rows: readonly (readonly [string, unknown])[]): string {
  return rows.map(([form, result]) => `${form} → ${ascii(result)}`).join("\n");
}

const NOW = new Date(Date.UTC(2026, 0, 15, 12, 0, 0));

/** The chart option as the cache file holds it, and its id. */
function cached(args: Record<string, unknown>): { id: string; text: string } | string {
  const [result, option] = runChart(args, null, NOW);
  if (option === null) return `refused ${JSON.stringify(result)}`;
  const id = saveChartConfig(option, "alice");
  return {
    id,
    text: readFileSync(join(process.env["CHART_CACHE_DIR"] ?? "", "alice", `${id}.json`), "utf-8"),
  };
}

let base: string;
beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "elpis-chart-numbers-"));
  vi.stubEnv("CHART_CACHE_DIR", base);
  vi.stubEnv("TZ", "UTC");
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(base, { recursive: true, force: true });
});

describe("numbers written into options and cache files", () => {
  it("cache file text and id of charts whose options hold whole and decimal numbers", () => {
    const calls: [string, Record<string, unknown>][] = [
      [
        "bar",
        {
          type: "bar",
          data: [
            { x: "a", y: 1 },
            { x: "b", y: 2.5 },
          ],
        },
      ],
      [
        "stacked percent",
        {
          type: "bar",
          stack: "percent",
          data: [
            { x: "a", g: "u", y: 1 },
            { x: "a", g: "v", y: 3 },
          ],
        },
      ],
      [
        "pie",
        {
          type: "pie",
          data: [
            { x: "a", y: 1 },
            { x: "b", y: 3 },
          ],
        },
      ],
      ["gauge", { type: "gauge", data: [{ value: 42 }] }],
      [
        "scatter with trend",
        {
          type: "scatter",
          trend: true,
          data: [
            { x: 1, y: 2 },
            { x: 2, y: 4 },
            { x: 3, y: 7 },
          ],
        },
      ],
      [
        "heatmap",
        {
          type: "heatmap",
          data: [
            { x: "a", y: "b", v: 2 },
            { x: "b", y: "a", v: 1 },
          ],
        },
      ],
      ["sankey", { type: "sankey", data: [{ source: "a", target: "b", value: 3 }] }],
      [
        "boxplot",
        {
          type: "boxplot",
          data: [
            { g: "a", v: 1 },
            { g: "a", v: 2 },
            { g: "a", v: 4 },
            { g: "a", v: 9 },
          ],
        },
      ],
    ];
    const rows = calls.map(([form, args]): [string, unknown] => [form, cached(args)]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "bar → {"id":"f8b361550ea8","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"bar\\", \\"unit\\": \\"\\", \\"table\\": {\\"columns\\": [\\"x\\", \\"y\\"], \\"rows\\": [[\\"a\\", 1], [\\"b\\", 2.5]], \\"truncated\\": false}}, \\"series\\": [{\\"type\\": \\"bar\\", \\"name\\": \\"y\\", \\"data\\": [1.0, 2.5], \\"emphasis\\": {\\"focus\\": \\"series\\"}, \\"barMaxWidth\\": 44, \\"itemStyle\\": {\\"borderRadius\\": [4, 4, 0, 0]}}], \\"tooltip\\": {\\"trigger\\": \\"axis\\", \\"axisPointer\\": {\\"type\\": \\"shadow\\"}}, \\"xAxis\\": {\\"type\\": \\"category\\", \\"data\\": [\\"a\\", \\"b\\"], \\"axisTick\\": {\\"show\\": false}, \\"boundaryGap\\": true, \\"name\\": \\"x\\"}, \\"yAxis\\": {\\"type\\": \\"value\\", \\"_fmt\\": true, \\"name\\": \\"y\\"}, \\"grid\\": {\\"top\\": 34, \\"left\\": 12, \\"right\\": 20, \\"bottom\\": 28}}"}
      stacked percent → {"id":"042779c4d8cb","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"bar\\", \\"unit\\": \\"%\\", \\"table\\": {\\"columns\\": [\\"x\\", \\"g\\", \\"y\\"], \\"rows\\": [[\\"a\\", \\"u\\", 1], [\\"a\\", \\"v\\", 3]], \\"truncated\\": false}}, \\"series\\": [{\\"type\\": \\"bar\\", \\"name\\": \\"u\\", \\"data\\": [25.0], \\"emphasis\\": {\\"focus\\": \\"series\\"}, \\"barMaxWidth\\": 44, \\"itemStyle\\": {\\"borderRadius\\": [0, 0, 0, 0], \\"borderColor\\": \\"@surface\\", \\"borderWidth\\": 1}, \\"stack\\": \\"total\\"}, {\\"type\\": \\"bar\\", \\"name\\": \\"v\\", \\"data\\": [75.0], \\"emphasis\\": {\\"focus\\": \\"series\\"}, \\"barMaxWidth\\": 44, \\"itemStyle\\": {\\"borderRadius\\": [4, 4, 0, 0], \\"borderColor\\": \\"@surface\\", \\"borderWidth\\": 1}, \\"stack\\": \\"total\\"}], \\"legend\\": {\\"type\\": \\"scroll\\", \\"top\\": 4, \\"left\\": \\"center\\", \\"icon\\": \\"roundRect\\", \\"itemWidth\\": 12, \\"itemHeight\\": 8}, \\"tooltip\\": {\\"trigger\\": \\"axis\\", \\"axisPointer\\": {\\"type\\": \\"shadow\\"}}, \\"xAxis\\": {\\"type\\": \\"category\\", \\"data\\": [\\"a\\"], \\"axisTick\\": {\\"show\\": false}, \\"boundaryGap\\": true, \\"name\\": \\"x\\"}, \\"yAxis\\": {\\"type\\": \\"value\\", \\"_fmt\\": true, \\"max\\": 100}, \\"grid\\": {\\"top\\": 60, \\"left\\": 12, \\"right\\": 20, \\"bottom\\": 28}}"}
      pie → {"id":"adb47edaada8","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"pie\\", \\"unit\\": \\"\\", \\"table\\": {\\"columns\\": [\\"x\\", \\"y\\"], \\"rows\\": [[\\"a\\", 1], [\\"b\\", 3]], \\"truncated\\": false}}, \\"series\\": [{\\"type\\": \\"pie\\", \\"name\\": \\"y\\", \\"data\\": [{\\"name\\": \\"b\\", \\"value\\": 3.0}, {\\"name\\": \\"a\\", \\"value\\": 1.0}], \\"center\\": [\\"50%\\", \\"56%\\"], \\"avoidLabelOverlap\\": true, \\"itemStyle\\": {\\"borderColor\\": \\"@surface\\", \\"borderWidth\\": 2, \\"borderRadius\\": 0}, \\"label\\": {\\"formatter\\": \\"{b}\\\\n{d} %\\", \\"color\\": \\"@ink2\\", \\"fontSize\\": 11, \\"lineHeight\\": 15}, \\"_lbl\\": {\\"pct\\": true}, \\"labelLine\\": {\\"length\\": 8, \\"length2\\": 10}, \\"emphasis\\": {\\"scale\\": true, \\"scaleSize\\": 4}, \\"radius\\": [\\"0%\\", \\"68%\\"]}], \\"tooltip\\": {\\"trigger\\": \\"item\\"}}"}
      gauge → {"id":"c875a96f088f","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"gauge\\", \\"unit\\": \\"\\", \\"table\\": {\\"columns\\": [\\"value\\"], \\"rows\\": [[42]], \\"truncated\\": false}}, \\"series\\": [{\\"type\\": \\"gauge\\", \\"startAngle\\": 210, \\"endAngle\\": -30, \\"min\\": 0, \\"max\\": 100, \\"radius\\": \\"88%\\", \\"center\\": [\\"50%\\", \\"58%\\"], \\"progress\\": {\\"show\\": true, \\"width\\": 16, \\"roundCap\\": true, \\"itemStyle\\": {\\"color\\": \\"@series1\\"}}, \\"axisLine\\": {\\"roundCap\\": true, \\"lineStyle\\": {\\"width\\": 16, \\"color\\": [[1, \\"@track\\"]]}}, \\"pointer\\": {\\"show\\": false}, \\"axisTick\\": {\\"show\\": false}, \\"splitLine\\": {\\"show\\": false}, \\"axisLabel\\": {\\"show\\": false}, \\"anchor\\": {\\"show\\": false}, \\"title\\": {\\"offsetCenter\\": [0, \\"34%\\"], \\"color\\": \\"@ink2\\", \\"fontSize\\": 13}, \\"detail\\": {\\"valueAnimation\\": true, \\"offsetCenter\\": [0, \\"0%\\"], \\"fontSize\\": 30, \\"fontWeight\\": 600, \\"color\\": \\"@ink\\", \\"formatter\\": \\"42\\\\n{sub|sur 100}\\", \\"rich\\": {\\"sub\\": {\\"fontSize\\": 12, \\"color\\": \\"@ink2\\", \\"padding\\": [6, 0, 0, 0]}}}, \\"data\\": [{\\"value\\": 42.0, \\"name\\": \\"value\\"}]}]}"}
      scatter with trend → {"id":"8a34961c4a03","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"scatter\\", \\"unit\\": \\"\\", \\"table\\": {\\"columns\\": [\\"x\\", \\"y\\"], \\"rows\\": [[1, 2], [2, 4], [3, 7]], \\"truncated\\": false}, \\"axes\\": [\\"x\\", \\"y\\"]}, \\"series\\": [{\\"type\\": \\"scatter\\", \\"name\\": \\"y\\", \\"data\\": [{\\"value\\": [1.0, 2.0]}, {\\"value\\": [2.0, 4.0]}, {\\"value\\": [3.0, 7.0]}], \\"symbolSize\\": 9, \\"emphasis\\": {\\"focus\\": \\"series\\"}, \\"itemStyle\\": {\\"opacity\\": 0.8, \\"borderColor\\": \\"@surface\\", \\"borderWidth\\": 1}}, {\\"type\\": \\"line\\", \\"name\\": \\"Tendance (R\\u{b2} = 0.99)\\", \\"symbol\\": \\"none\\", \\"data\\": [[1.0, 1.833333333333333], [3.0, 6.833333333333333]], \\"lineStyle\\": {\\"type\\": \\"dashed\\", \\"width\\": 1.5, \\"color\\": \\"@ink2\\"}, \\"itemStyle\\": {\\"color\\": \\"@ink2\\"}, \\"tooltip\\": {\\"show\\": false}, \\"silent\\": true}], \\"xAxis\\": {\\"type\\": \\"value\\", \\"scale\\": true, \\"name\\": \\"x\\", \\"nameLocation\\": \\"middle\\", \\"nameGap\\": 26, \\"_fmt\\": true, \\"splitLine\\": {\\"show\\": true}}, \\"yAxis\\": {\\"type\\": \\"value\\", \\"scale\\": true, \\"name\\": \\"y\\", \\"_fmt\\": true}, \\"tooltip\\": {\\"trigger\\": \\"item\\"}, \\"legend\\": {\\"type\\": \\"scroll\\", \\"top\\": 4, \\"left\\": \\"center\\", \\"icon\\": \\"roundRect\\", \\"itemWidth\\": 12, \\"itemHeight\\": 8}, \\"grid\\": {\\"top\\": 60, \\"left\\": 12, \\"right\\": 20, \\"bottom\\": 40}}"}
      heatmap → {"id":"4da6bceeecfc","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"heatmap\\", \\"unit\\": \\"\\", \\"table\\": {\\"columns\\": [\\"x\\", \\"y\\", \\"v\\"], \\"rows\\": [[\\"a\\", \\"b\\", 2], [\\"b\\", \\"a\\", 1]], \\"truncated\\": false}}, \\"visualMap\\": {\\"min\\": 1.0, \\"max\\": 2.0, \\"calculable\\": true, \\"orient\\": \\"horizontal\\", \\"left\\": \\"center\\", \\"bottom\\": 2, \\"itemWidth\\": 12, \\"itemHeight\\": 160, \\"inRange\\": {\\"color\\": \\"@seq\\"}, \\"textStyle\\": {\\"color\\": \\"@ink2\\"}}, \\"xAxis\\": {\\"type\\": \\"category\\", \\"data\\": [\\"a\\", \\"b\\"], \\"splitArea\\": {\\"show\\": false}, \\"axisTick\\": {\\"show\\": false}, \\"axisLine\\": {\\"show\\": false}}, \\"yAxis\\": {\\"type\\": \\"category\\", \\"data\\": [\\"b\\", \\"a\\"], \\"inverse\\": true, \\"axisTick\\": {\\"show\\": false}, \\"axisLine\\": {\\"show\\": false}}, \\"series\\": [{\\"type\\": \\"heatmap\\", \\"data\\": [{\\"value\\": [0, 0, 2.0], \\"name\\": \\"a \\u{b7} b : 2\\", \\"label\\": {\\"color\\": \\"@onhi\\"}}, {\\"value\\": [1, 1, 1.0], \\"name\\": \\"b \\u{b7} a : 1\\", \\"label\\": {\\"color\\": \\"@onlo\\"}}], \\"label\\": {\\"show\\": true, \\"fontSize\\": 10}, \\"_lbl\\": {\\"v\\": 2}, \\"itemStyle\\": {\\"borderColor\\": \\"@surface\\", \\"borderWidth\\": 2, \\"borderRadius\\": 3}, \\"emphasis\\": {\\"itemStyle\\": {\\"borderColor\\": \\"@ink\\", \\"borderWidth\\": 1}}, \\"tooltip\\": {\\"formatter\\": \\"{b}\\"}}], \\"tooltip\\": {\\"trigger\\": \\"item\\"}, \\"grid\\": {\\"top\\": 34, \\"left\\": 12, \\"right\\": 20, \\"bottom\\": 64}}"}
      sankey → {"id":"3731a8ce2818","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"sankey\\", \\"unit\\": \\"\\", \\"table\\": {\\"columns\\": [\\"source\\", \\"target\\", \\"value\\"], \\"rows\\": [[\\"a\\", \\"b\\", 3]], \\"truncated\\": false}}, \\"series\\": [{\\"type\\": \\"sankey\\", \\"data\\": [{\\"name\\": \\"a\\"}, {\\"name\\": \\"b\\"}], \\"links\\": [{\\"source\\": \\"a\\", \\"target\\": \\"b\\", \\"value\\": 3.0}], \\"top\\": 16, \\"bottom\\": 16, \\"left\\": 8, \\"right\\": 110, \\"nodeWidth\\": 14, \\"nodeGap\\": 12, \\"layoutIterations\\": 64, \\"draggable\\": true, \\"emphasis\\": {\\"focus\\": \\"adjacency\\"}, \\"lineStyle\\": {\\"color\\": \\"gradient\\", \\"curveness\\": 0.5, \\"opacity\\": 0.32}, \\"itemStyle\\": {\\"borderWidth\\": 0, \\"borderRadius\\": 2}, \\"label\\": {\\"color\\": \\"@ink\\", \\"fontSize\\": 12}}], \\"tooltip\\": {\\"trigger\\": \\"item\\"}}"}
      boxplot → {"id":"a132d5b6d6fb","text":"{\\"animationDuration\\": 500, \\"animationEasing\\": \\"cubicOut\\", \\"_elpis\\": {\\"kind\\": \\"boxplot\\", \\"unit\\": \\"\\", \\"table\\": {\\"columns\\": [\\"g\\", \\"v\\"], \\"rows\\": [[\\"a\\", 1], [\\"a\\", 2], [\\"a\\", 4], [\\"a\\", 9]], \\"truncated\\": false}}, \\"xAxis\\": {\\"type\\": \\"category\\", \\"data\\": [\\"a\\"], \\"axisTick\\": {\\"show\\": false}, \\"name\\": \\"g\\", \\"jitter\\": 22, \\"jitterOverlap\\": false}, \\"yAxis\\": {\\"type\\": \\"value\\", \\"scale\\": true, \\"_fmt\\": true, \\"name\\": \\"v\\"}, \\"series\\": [{\\"type\\": \\"boxplot\\", \\"name\\": \\"Distribution\\", \\"data\\": [[1.0, 1.75, 3.0, 5.25, 9.0]], \\"boxWidth\\": [12, 46], \\"itemStyle\\": {\\"color\\": \\"@series1a\\", \\"borderColor\\": \\"@series1\\", \\"borderWidth\\": 1.5}}, {\\"type\\": \\"scatter\\", \\"name\\": \\"Valeurs\\", \\"data\\": [[0, 1.0], [0, 2.0], [0, 4.0], [0, 9.0]], \\"symbolSize\\": 5, \\"itemStyle\\": {\\"color\\": \\"@ink2\\", \\"opacity\\": 0.35}, \\"z\\": 3}], \\"tooltip\\": {\\"trigger\\": \\"item\\"}, \\"legend\\": {\\"type\\": \\"scroll\\", \\"top\\": 4, \\"left\\": \\"center\\", \\"icon\\": \\"roundRect\\", \\"itemWidth\\": 12, \\"itemHeight\\": 8}, \\"grid\\": {\\"top\\": 60, \\"left\\": 12, \\"right\\": 20, \\"bottom\\": 36}}"}"
    `);
  });

  it("a refused chart's example and a non-finite value", () => {
    const rows: [string, unknown][] = [
      ["candlestick without data", runChart({ type: "candlestick", data: [] }, null, NOW)[0]],
      ["non-finite value", cached({ type: "bar", data: [{ x: "a", y: Number.NaN }] })],
    ];
    expect(table(rows)).toMatchInlineSnapshot(`
      "candlestick without data → {"ok":false,"error":"invalid_chart_spec","message":"data is empty or unreadable","fix":"data = a list of rows, one per category or point.","example":{"data":[{"month":"Jan","sales":120},{"month":"Feb","sales":135}]}}
      non-finite value → "refused {\\"ok\\":false,\\"error\\":\\"invalid_chart_spec\\",\\"message\\":\\"no numeric column to plot (columns: x, y)\\",\\"fix\\":\\"add a column of numbers, or name it with y=[\\\\\\"column\\\\\\"]\\",\\"example\\":{\\"data\\":[{\\"category\\":\\"A\\",\\"value\\":12},{\\"category\\":\\"B\\",\\"value\\":7}]}}""
    `);
  });
});

describe("labels and names written from numbers", () => {
  it("categories and series names from numbers in each decoded form", () => {
    const forms: [string, unknown][] = [
      ["integer", 5],
      ["decimal", 5.5],
      ["small decimal", 0.00001],
      ["float wrapper whole", decodeJson("5.0")],
      ["long integer", 12345678901234567890n],
    ];
    const rows: [string, unknown][] = [];
    for (const [form, v] of forms) {
      const [, option] = runChart(
        {
          type: "bar",
          data: [
            { x: v, y: 1 },
            { x: "z", y: 2 },
          ],
        },
        null,
        NOW,
      );
      rows.push([`category ${form}`, (option?.["xAxis"] as { data?: unknown } | undefined)?.data ?? null]);
      const [, named] = runChart(
        {
          type: "line",
          data: [
            { x: "a", s: v, y: 1 },
            { x: "b", s: v, y: 2 },
          ],
        },
        null,
        NOW,
      );
      rows.push([
        `series name ${form}`,
        ((named?.["series"] ?? []) as { name?: unknown }[]).map((s) => s.name),
      ]);
    }
    const [result] = runChart({ type: "bar", data: '[{"x": 5.0, "y": 1}, {"x": 2, "y": NaN}]' }, null, NOW);
    rows.push(["data as JSON text with 5.0 and NaN", result]);
    const [, text] = runChart({ type: "bar", data: '[{"x": 5.0, "y": 1}, {"x": 2, "y": 3}]' }, null, NOW);
    rows.push([
      "categories of data as JSON text",
      (text?.["xAxis"] as { data?: unknown } | undefined)?.data ?? null,
    ]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "category integer → ["5","z"]
      series name integer → ["s","y"]
      category decimal → ["5.5","z"]
      series name decimal → ["s","y"]
      category small decimal → ["1e-05","z"]
      series name small decimal → ["s","y"]
      category float wrapper whole → ["5","z"]
      series name float wrapper whole → ["s","y"]
      category long integer → ["12345678901234567890","z"]
      series name long integer → ["s","y"]
      data as JSON text with 5.0 and NaN → {"ok":true,"summary":"bar \\u{b7} x=y (2) \\u{b7} series: x","chart_type":"bar","fixes":["data sent as a JSON string: decoded"]}
      categories of data as JSON text → ["#1","#2"]"
    `);
  });
});

describe("chart types, references, user names and repeated calls", () => {
  it("type names folded", () => {
    const names = [
      "Barres",
      "BARR\u{c9}S",
      "Diagramme \u{e0} barres",
      "camembert",
      "Cam\u{e9}mbert",
      "\u{fb01}ux",
      "\u{ff42}\u{ff41}\u{ff52}",
      "polarArea",
      "Polar-Area",
      "nuage de points",
    ];
    const rows = names.map((n): [string, unknown] => [n, resolveKind(n)]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "Barres → ["bar",{},"type 'Barres' read as 'bar'"]
      BARRÉS → ["bar",{},"type 'BARR\\u{c9}S' read as 'bar'"]
      Diagramme à barres → ["bar",{},"type 'Diagramme \\u{e0} barres' read as 'bar' (closest match)"]
      camembert → ["pie",{},"type 'camembert' read as 'pie'"]
      Camémbert → ["pie",{},"type 'Cam\\u{e9}mbert' read as 'pie'"]
      ﬁux → [null,{},null]
      ｂａｒ → ["bar",{},"type '\\u{ff42}\\u{ff41}\\u{ff52}' read as 'bar'"]
      polarArea → ["rose",{},"type 'polarArea' read as 'rose'"]
      Polar-Area → ["rose",{},"type 'Polar-Area' read as 'rose'"]
      nuage de points → ["scatter",{},"type 'nuage de points' read as 'scatter'"]"
    `);
  });

  it("references followed by a letter or digit of each class, user names", () => {
    const after = ["", " ", "a", "_", "\u{e9}", "\u{661}", "\u{10d50}", "\u{1c89}", "\u{1f600}", "-"];
    const rows: [string, unknown][] = after.map((c): [string, unknown] => [
      `!0123456789ab then ${JSON.stringify(c)}`,
      [...refsGraphiques(`see !0123456789ab${c}`)],
    ]);
    for (const n of ["alice", "\u{c9}lise", "a.b", "\u{10d50}x", "\u{1c89}", "", "--"])
      rows.push([`user name ${JSON.stringify(n)}`, nomSur(n)]);
    expect(table(rows)).toMatchInlineSnapshot(`
      "!0123456789ab then "" → ["0123456789ab"]
      !0123456789ab then " " → ["0123456789ab"]
      !0123456789ab then "a" → []
      !0123456789ab then "_" → []
      !0123456789ab then "é" → []
      !0123456789ab then "١" → []
      !0123456789ab then "𐵐" → ["0123456789ab"]
      !0123456789ab then "Ᲊ" → ["0123456789ab"]
      !0123456789ab then "😀" → ["0123456789ab"]
      !0123456789ab then "-" → ["0123456789ab"]
      user name "alice" → "alice"
      user name "Élise" → "\\u{c9}lise"
      user name "a.b" → "ab"
      user name "𐵐x" → "x"
      user name "Ᲊ" → "guest"
      user name "" → "guest"
      user name "--" → "--""
    `);
  });

  it("a call sent again: same keys in another order, a whole float, a long integer", () => {
    const again = (a: Record<string, unknown>, b: Record<string, unknown>): unknown => {
      reinitialiserRefus();
      runChart(a, "s", NOW);
      return runChart(b, "s", NOW)[0]["repeated"] ?? null;
    };
    const rows: [string, unknown][] = [
      ["same call", again({ type: "bar", data: [] }, { type: "bar", data: [] })],
      ["keys reordered", again({ type: "bar", data: [], title: "t" }, { title: "t", data: [], type: "bar" })],
      ["5 then 5.0", again({ type: "bar", data: [], n: 5 }, { type: "bar", data: [], n: decodeJson("5.0") })],
      [
        "long integer twice",
        again({ type: "bar", data: [], n: 2n ** 70n }, { type: "bar", data: [], n: 2n ** 70n }),
      ],
      [
        "other session",
        (() => {
          reinitialiserRefus();
          runChart({ type: "bar", data: [] }, "s", NOW);
          return runChart({ type: "bar", data: [] }, "t", NOW)[0]["repeated"] ?? null;
        })(),
      ],
    ];
    reinitialiserRefus();
    expect(table(rows)).toMatchInlineSnapshot(`
      "same call → 2
      keys reordered → 2
      5 then 5.0 → null
      long integer twice → 2
      other session → null"
    `);
  });
});
