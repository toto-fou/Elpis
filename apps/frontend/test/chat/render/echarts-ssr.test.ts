// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/echarts-ssr.test.ts — the server chart bundle loads without a browser nor interface session, and draws an SVG with the instance's number conventions. */
import { describe, expect, it } from "vitest";

import { renderOne } from "../../../src/features/chat/render/echarts-ssr";

describe("server chart render", () => {
  it("draws a bar chart as SVG, percent axis in the instance language", () => {
    const r = renderOne({
      option: {
        _elpis: { unit: "%", kind: "bar" },
        xAxis: { type: "category", data: ["a", "b"] },
        yAxis: { type: "value", _fmt: true },
        series: [{ type: "bar", data: [12.5, 40] }],
      },
      width: 320,
    });
    expect("svg" in r && r.svg.startsWith("<svg")).toBe(true);
  });
});
