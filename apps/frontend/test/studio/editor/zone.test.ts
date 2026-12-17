// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/editor/zone.test.ts — the zone mask: white where the zone is, at the image's resolution, enlarged by 2 % of the short side, erased parts black. */
import { describe, expect, it } from "vitest";

import {
  dilate,
  hasZone,
  maskMargin,
  rasterizeZone,
  scaleZone,
  zoneMaskPixels,
} from "../../../src/features/studio/editor/zone";
import type { ZoneShape } from "../../../src/features/studio/editor/zone";

/** Value of the mask's red channel at (x, y). */
function at(rgba: Uint8ClampedArray, width: number, x: number, y: number): number | undefined {
  return rgba[(y * width + x) * 4];
}

describe("zone raster", () => {
  const size = { width: 10, height: 6 };

  it("a rectangle covers the pixels whose centre it holds", () => {
    const m = rasterizeZone([{ kind: "rectangle", rect: { x: 2, y: 1, width: 3, height: 2 } }], size);
    const lit = [...m.keys()].filter((i) => m[i] === 1);
    expect(lit).toEqual([12, 13, 14, 22, 23, 24]);
  });

  it("a lasso fills its inside", () => {
    const triangle: ZoneShape = {
      kind: "lasso",
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 6 },
      ],
    };
    const m = rasterizeZone([triangle], size);
    expect(m[0]).toBe(1);
    expect(m[8]).toBe(1);
    expect(m[5 * 10 + 9]).toBe(0);
    expect(m[5 * 10]).toBe(1);
  });

  it("a brush paints a capsule, the eraser removes from it", () => {
    const stroke = (erase: boolean, x: number): ZoneShape => ({
      kind: "stroke",
      points: [
        { x, y: 3 },
        { x: x + 4, y: 3 },
      ],
      radius: 1,
      erase,
    });
    const m = rasterizeZone([stroke(false, 1), stroke(true, 3)], size);
    expect(m[3 * 10 + 1]).toBe(1);
    expect(m[3 * 10 + 4]).toBe(0);
    expect(m[3 * 10 + 8]).toBe(0);
    expect(m[0]).toBe(0);
  });

  it("a single brush touch paints a dot", () => {
    const m = rasterizeZone([{ kind: "stroke", points: [{ x: 5, y: 3 }], radius: 1, erase: false }], size);
    expect(m.reduce((n, v) => n + v, 0)).toBe(4);
  });
});

describe("zone enlargement", () => {
  it("the margin is 2 % of the short side, at least one pixel", () => {
    expect(maskMargin({ width: 1024, height: 768 })).toBe(15);
    expect(maskMargin({ width: 20, height: 20 })).toBe(1);
  });

  it("dilation grows the zone by the radius on every side, and no further", () => {
    const size = { width: 9, height: 9 };
    const m = new Uint8Array(81);
    m[4 * 9 + 4] = 1;
    const d = dilate(m, size, 2);
    const lit = [...d.keys()].filter((i) => d[i] === 1).map((i) => [i % 9, Math.floor(i / 9)]);
    expect(lit).toHaveLength(25);
    expect(lit.every(([x, y]) => Math.abs((x ?? 0) - 4) <= 2 && Math.abs((y ?? 0) - 4) <= 2)).toBe(true);
  });

  it("dilation stops at the image border", () => {
    const m = new Uint8Array(5);
    m[0] = 1;
    expect([...dilate(m, { width: 5, height: 1 }, 2)]).toEqual([1, 1, 1, 0, 0]);
  });
});

describe("mask export", () => {
  it("is opaque RGBA at the image's resolution, white on the enlarged zone, black elsewhere", () => {
    const size = { width: 100, height: 50 };
    const rgba = zoneMaskPixels([{ kind: "rectangle", rect: { x: 40, y: 20, width: 10, height: 10 } }], size);
    expect(rgba).not.toBeNull();
    if (!rgba) return;
    expect(rgba.length).toBe(100 * 50 * 4);
    // Margin of 1 px (2 % of 50): column 39 joins, column 38 does not.
    expect(at(rgba, 100, 45, 25)).toBe(255);
    expect(at(rgba, 100, 39, 25)).toBe(255);
    expect(at(rgba, 100, 38, 25)).toBe(0);
    expect(at(rgba, 100, 50, 30)).toBe(255);
    expect(at(rgba, 100, 51, 25)).toBe(0);
    expect([...rgba.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    const white = (25 * 100 + 45) * 4;
    expect([...rgba.slice(white, white + 4)]).toEqual([255, 255, 255, 255]);
  });

  it("a zone erased away gives no mask", () => {
    const shapes: ZoneShape[] = [
      { kind: "rectangle", rect: { x: 0, y: 0, width: 4, height: 4 } },
      { kind: "stroke", points: [{ x: 2, y: 2 }], radius: 10, erase: true },
    ];
    expect(hasZone(shapes)).toBe(true);
    expect(zoneMaskPixels(shapes, { width: 8, height: 8 })).toBeNull();
    expect(hasZone([{ kind: "stroke", points: [{ x: 1, y: 1 }], radius: 2, erase: true }])).toBe(false);
  });

  it("a zone follows its image to a new resolution", () => {
    const [s] = scaleZone(
      [{ kind: "rectangle", rect: { x: 10, y: 10, width: 20, height: 20 } }],
      { width: 100, height: 100 },
      { width: 50, height: 50 },
    );
    expect(s).toEqual({ kind: "rectangle", rect: { x: 5, y: 5, width: 10, height: 10 } });
  });
});
