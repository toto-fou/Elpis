// SPDX-License-Identifier: MIT
/** packages/office/test/design/theme.test.ts — the one design of the files: whatever the brand colour, texts read and series can be told apart. */
import { describe, expect, it } from "vitest";

import { colorBlindDifference, contrast, readColor } from "../../src/design/color";
import { onPaper, readTheme } from "../../src/design/theme";
import type { Theme } from "../../src/design/theme";
import { colorOf } from "../../src/design/theme-part";
import { Notes } from "../../src/input/fields";
import { x } from "../../src/ooxml/xml";

const theme = (given: unknown): Theme => readTheme(given, new Notes());
const BRANDS = [
  "corporate",
  "slate",
  "emerald",
  "plum",
  "sand",
  "midnight",
  "carbon",
  "#FFD400",
  "#00693C",
  "#E2001A",
  "#111111",
  "#7FE7DC",
];

describe.each(BRANDS)("theme %s", (name) => {
  const {
    background,
    surface,
    accentSoft,
    ink,
    inkSoft,
    muted,
    accentInk,
    positive,
    negative,
    warning,
    series,
  } = theme(name);
  it("keeps its texts readable", () => {
    for (const color of [ink, inkSoft, accentInk, positive, negative, warning])
      expect(contrast(color, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, accentSoft)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ink, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, background)).toBeGreaterThanOrEqual(3);
  });
  it("keeps neighbouring series apart, for colour-blind readers too", () => {
    expect(new Set(series).size).toBe(series.length);
    for (const [i, color] of series.slice(0, 4).entries())
      if (i > 0) expect(colorBlindDifference(color, series[i - 1] ?? "")).toBeGreaterThanOrEqual(6);
  });
});

describe("what a model asks", () => {
  it("understands names, colours and fonts, and says when it does not", () => {
    const notes = new Notes();
    expect(readTheme("Vert", notes).name).toBe("emerald");
    expect(readTheme({ accent: "rgb(0, 105, 60)", font: "Arial" }, notes)).toMatchObject({
      accent: "00693C",
      bodyFont: "Arial",
      headingFont: "Arial",
    });
    expect({ ...notes }).toEqual({ fixes: [], warnings: [] });
    expect(readTheme("corporat", notes).name).toBe("corporate");
    expect(readTheme("zzz", notes).name).toBe("corporate");
    expect([notes.fixes.length, notes.warnings.length]).toEqual([1, 1]);
    expect([readColor("#0b6"), readColor("bleu"), readColor("perhaps")]).toEqual(["00BB66", "1F5FAE", null]);
    readTheme({ brand: "#00693C", palette: ["#111111"] }, notes);
    expect(notes.fixes.at(-1)).toBe("theme.'brand' read as 'accent'");
    expect(notes.warnings.at(-1)).toBe("theme.'palette' is not known: it is ignored");
  });
  it("says when an accent is no colour it knows", () => {
    const notes = new Notes();
    readTheme({ accent: "crimson" }, notes);
    expect(notes.warnings).toEqual([
      "theme.accent 'crimson' is not understood: give a colour like '#00693C'",
    ]);
  });
  it.each(["75%", "75000"])("reads a share written %s", (val) => {
    const color = x("a:srgbClr", { val: "336699" }, x("a:lumMod", { val }));
    expect(colorOf(x("a:solidFill", null, color))).toBe("264D73");
  });
  it("puts a dark look on white paper", () => {
    const paper = onPaper(theme("midnight"));
    expect(paper.background).toBe("FFFFFF");
    expect(contrast(paper.accentInk, "FFFFFF")).toBeGreaterThanOrEqual(4.5);
  });
});
