// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/echarts-ssr.test.ts — the server chart bundle loads without a browser nor interface session, and draws an SVG in the language of the file it goes into. */
import { describe, expect, it } from "vitest";

import type { RawOption } from "../../../src/features/chat/render/chart-option";
import { renderOne } from "../../../src/features/chat/render/echarts-ssr";

/** Texts of the SVG drawn, their no-break spaces made plain. */
function textsOf(option: RawOption, language?: string): string[] {
  const r = renderOne({ option, width: 640, ...(language === undefined ? {} : { language }) });
  if (!("svg" in r)) throw new Error(r.error);
  return [...r.svg.matchAll(/<text[^>]*>([^<]*)<\/text>/gu)].map((m) =>
    (m[1] ?? "").replace(/[\u00a0\u202f]/gu, " "),
  );
}

describe("server chart render", () => {
  const share: RawOption = {
    _elpis: { unit: "%", kind: "bar" },
    xAxis: { type: "category", data: ["a", "b"] },
    yAxis: { type: "value", _fmt: true, max: 1.5, interval: 0.5 },
    series: [{ type: "bar", data: [0.5, 1] }],
  };
  const day = (month: number): number => Date.UTC(2026, month, 1, 12);
  const dated: RawOption = {
    _elpis: { kind: "line" },
    xAxis: { type: "time" },
    yAxis: { type: "value" },
    series: [{ type: "line", data: [0, 1, 2, 3, 4, 5].map((m) => [day(m), m]) }],
  };

  it.each([
    ["fr-FR", "1,5 %", "Fév"],
    ["en-US", "1.5%", "Feb"],
    ["de-DE", "1,5 %", "Mrz"],
    ["pt-BR", "1,5%", "Feb"],
    [undefined, "1.5%", "Feb"],
  ])("writes numbers, percentages and months in the language of the file: %s", (language, top, month) => {
    expect(textsOf(share, language)).toContain(top);
    expect(textsOf(dated, language).some((text) => text.startsWith(month))).toBe(true);
  });
});
