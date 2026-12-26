// SPDX-License-Identifier: MIT
/** packages/office/test/charts/drawing.test.ts — a drawing in SVG becomes shapes someone can change: plain geometry, places, gradients, texts, and few shapes when there are many marks. */
import { describe, expect, it } from "vitest";

import { marksIn } from "../../src/charts/drawing";
import type { Label, Mark, Outline } from "../../src/charts/drawing";
import { readTheme } from "../../src/design/theme";
import type { Plotter } from "../../src/input/context";
import { Notes } from "../../src/input/fields";

const theme = readTheme("", new Notes());
const drawn = (inside: string, notes = new Notes()): Mark[] => {
  const plot: Plotter = () => ({ svg: `<svg width="400" height="244">${inside}</svg>` });
  return marksIn(
    { width: 400, height: 200 },
    {},
    { name: "!1", theme, scale: 1, plot, language: "en-US", notes },
  );
};
const outlines = (inside: string): Outline[] =>
  drawn(inside).filter((mark): mark is Outline => mark.form === "outline");
/** Two marks that hold the corners, so that the drawing keeps its place. */
const CORNERS = '<path d="M0 0h1v1h-1Z" fill="#000"/><path d="M399 199h1v1h-1Z" fill="#000"/>';
const shapeOf = (path: string, look = 'fill="#1F5FAE"'): Outline | undefined =>
  outlines(`${CORNERS}<path d="${path}" ${look}/>`)[2];

describe("a chart drawn as shapes", () => {
  it("is asked for in the language of the file", () => {
    const asked: string[] = [];
    const plot: Plotter = ({ language }) => {
      asked.push(language);
      return { error: "no root" };
    };
    marksIn(
      { width: 400, height: 200 },
      {},
      {
        name: "!1",
        theme,
        scale: 1,
        plot,
        language: "de-DE",
        notes: new Notes(),
      },
    );
    expect(asked).toEqual(["de-DE"]);
  });

  it("is told when it shows nothing", () => {
    const notes = new Notes();
    expect(drawn("", notes)).toEqual([]);
    expect(notes.warnings).toEqual(["chart !1 draws nothing: check its data; a grey frame marks its place"]);
  });

  it("has the plain geometry of Office where there is one", () => {
    expect(shapeOf("M10 20l30 0l0 40l-30 0Z")).toMatchObject({
      shape: "rect",
      box: { x: 10, y: 20, width: 30, height: 40 },
    });
    expect(shapeOf("M60 50A10 10 0 1 1 60 49.999Z")?.shape).toBe("ellipse");
    expect(shapeOf("M10 20L50 80", 'fill="none" stroke="#000" stroke-width="2"')).toMatchObject({
      shape: "line",
      line: { color: "000000", width: 2 },
    });
    expect(shapeOf("M0 0L10 20L30 5Z")?.shape).toBe("free");
  });

  it("keeps the ends of its arcs and the reach of its curves", () => {
    const quarter = shapeOf("M100 50A50 50 0 0 1 50 100");
    const [, curve] = quarter?.steps ?? [];
    expect(curve?.[0]).toBe("C");
    expect(curve?.slice(-2)).toEqual([expect.closeTo(50, 6), expect.closeTo(100, 6)]);
    expect(quarter?.box).toMatchObject({
      width: expect.closeTo(50, 6) as number,
      height: expect.closeTo(50, 6) as number,
    });
    const large = shapeOf("M100 50A50 50 0 1 1 50 0L50 50Z");
    expect(large?.box).toMatchObject({
      x: expect.closeTo(0, 6) as number,
      height: expect.closeTo(100, 6) as number,
    });
  });

  it("follows the transforms, up to the gradient of a turned shape", () => {
    const [, , moved, turned] = outlines(
      `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="rgb(31,95,174)"/></linearGradient></defs>${CORNERS}
      <g transform="translate(100 10)"><path d="M0 0h10v10h-10Z" transform="matrix(2,0,0,2,5,5)" fill="rgba(31,95,174,0.5)"/></g>
      <path d="M0 0h10v100h-10Z" transform="matrix(0,-1,1,0,50,150)" fill="url(#g)"/>`,
    );
    expect(moved).toMatchObject({
      box: { x: 105, y: 15, width: 20, height: 20 },
      fill: { stops: [{ opacity: 0.5 }] },
    });
    expect(turned?.box).toMatchObject({ width: 100, height: 10 });
    expect(turned?.fill).toMatchObject({
      angle: 0,
      stops: [
        { at: 0, color: "FFFFFF" },
        { at: 1, color: "1F5FAE" },
      ],
    });
  });

  it("has texts someone can retype, turned and placed as they were", () => {
    const [text] = drawn(
      `${CORNERS}<text x="0" y="4" dominant-baseline="central" text-anchor="end" transform="matrix(0,-1,1,0,40,90)" style="font:bold 14px sans-serif" fill="#4B5563">Sales &amp; more</text>`,
    ).filter((mark): mark is Label => mark.form === "label");
    expect(text).toMatchObject({
      text: "Sales & more",
      x: 44,
      y: 90,
      angle: -90,
      align: "r",
      size: 14,
      bold: true,
    });
  });

  it("is one shape for the lines of a grid and for the cells of a colour when there are many", () => {
    const line = (y: number): string => `<path d="M0 ${y}L400 ${y}" fill="none" stroke="#DDD"/>`;
    expect(outlines([1, 2, 3, 4].map((i) => line(i * 40)).join(""))).toHaveLength(1);
    const cells = Array.from({ length: 900 }, (_, i) => {
      const [x, y] = [(i % 45) * 8, Math.floor(i / 45) * 8];
      return `<path d="M${x} ${y}h7v7h-7Z" fill="${["#1F5FAE", "#9EC5F4", "#EEF4FC"][i % 3] ?? ""}"/>`;
    });
    const joined = outlines(cells.join(""));
    expect(joined).toHaveLength(3);
    expect(joined[0]?.steps.filter(([name]) => name === "M")).toHaveLength(300);
  });

  it("fits its box, whatever room the drawing takes", () => {
    const [wide] = outlines('<path d="M-100 -50h800v600h-800Z" fill="#1F5FAE"/>');
    expect(wide?.box.width).toBeCloseTo(200 * (800 / 600));
    expect(wide?.box.height).toBeCloseTo(200);
    expect(drawn('<rect width="400" height="244" fill="none"/>')).toEqual([]);
  });
});
