// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/editor/geometry.test.ts — crop frame and ratios, straighten inner crop, rotation and downscale sizes, zoom steps. */
import { describe, expect, it } from "vitest";

import {
  cropRatioValue,
  downscaledSize,
  dragCrop,
  fitRatio,
  fitZoom,
  isFullRect,
  percentSize,
  resizeCrop,
  rotatedSize,
  roundRect,
  straightenedSize,
  zoomIn,
  zoomOut,
} from "../../../src/features/studio/editor/geometry";

const IMAGE = { width: 1000, height: 500 };

describe("crop ratios", () => {
  it("free has no ratio, original follows the image, named ratios are width over height", () => {
    expect(cropRatioValue("free", IMAGE)).toBeNull();
    expect(cropRatioValue("original", IMAGE)).toBe(2);
    expect(cropRatioValue("4:3", IMAGE)).toBeCloseTo(4 / 3);
    expect(cropRatioValue("9:16", IMAGE)).toBeCloseTo(0.5625);
  });

  it("choosing a ratio frames the largest centred area of that ratio", () => {
    expect(fitRatio(IMAGE, 1)).toEqual({ x: 250, y: 0, width: 500, height: 500 });
    expect(fitRatio(IMAGE, 4)).toEqual({ x: 0, y: 125, width: 1000, height: 250 });
    expect(fitRatio(IMAGE, null)).toEqual({ x: 0, y: 0, width: 1000, height: 500 });
  });
});

describe("crop drag", () => {
  const start = { x: 100, y: 100, width: 400, height: 200 };

  it("a free corner moves only its two edges", () => {
    expect(dragCrop(start, "se", 50, 30, null, IMAGE)).toEqual({ x: 100, y: 100, width: 450, height: 230 });
    expect(dragCrop(start, "nw", -20, 10, null, IMAGE)).toEqual({ x: 80, y: 110, width: 420, height: 190 });
  });

  it("a free edge stops at the image border and never crosses the opposite edge", () => {
    expect(dragCrop(start, "e", 900, 0, null, IMAGE)).toEqual({ x: 100, y: 100, width: 900, height: 200 });
    expect(dragCrop(start, "n", 0, 500, null, IMAGE).height).toBe(8);
  });

  it("a corner at a fixed ratio keeps the ratio and the opposite corner", () => {
    const r = dragCrop(start, "se", 100, 0, 2, IMAGE);
    expect(r).toEqual({ x: 100, y: 100, width: 500, height: 250 });
    const nw = dragCrop(start, "nw", -40, 0, 2, IMAGE);
    expect(nw.x + nw.width).toBe(500);
    expect(nw.y + nw.height).toBe(300);
    expect(nw.width / nw.height).toBeCloseTo(2);
  });

  it("a corner at a fixed ratio stops where the first border is reached", () => {
    const r = dragCrop(start, "se", 2000, 2000, 2, IMAGE);
    expect(r.y + r.height).toBeCloseTo(500);
    expect(r.width).toBeCloseTo(800);
  });

  it("an edge at a fixed ratio grows the other side around the centre line", () => {
    const r = dragCrop(start, "e", 100, 0, 2, IMAGE);
    expect(r).toEqual({ x: 100, y: 75, width: 500, height: 250 });
  });

  it("moving the frame keeps it inside the image", () => {
    expect(dragCrop(start, "move", 900, -500, null, IMAGE)).toEqual({
      x: 600,
      y: 0,
      width: 400,
      height: 200,
    });
  });

  it("typed sizes keep the centre, follow the ratio and stay inside the image", () => {
    expect(resizeCrop(start, "width", 200, null, IMAGE)).toEqual({ x: 200, y: 100, width: 200, height: 200 });
    expect(resizeCrop(start, "width", 300, 1.5, IMAGE)).toEqual({ x: 150, y: 100, width: 300, height: 200 });
    const big = resizeCrop(start, "height", 900, 2, IMAGE);
    expect(roundRect(big, IMAGE)).toEqual({ x: 0, y: 0, width: 1000, height: 500 });
  });

  it("the applied frame is whole pixels inside the image", () => {
    expect(roundRect({ x: -3.2, y: 10.6, width: 2000, height: 0.2 }, IMAGE)).toEqual({
      x: 0,
      y: 11,
      width: 1000,
      height: 1,
    });
    expect(isFullRect({ x: 0.2, y: 0, width: 999.7, height: 500 }, IMAGE)).toBe(true);
    expect(isFullRect({ x: 0, y: 0, width: 990, height: 500 }, IMAGE)).toBe(false);
  });
});

describe("rotation and straighten sizes", () => {
  it("a quarter turn swaps the sides", () => {
    expect(rotatedSize({ width: 1024, height: 768 })).toEqual({ width: 768, height: 1024 });
  });

  it("straightening keeps the size at 0° and crops to the inner frame otherwise", () => {
    expect(straightenedSize({ width: 1024, height: 1024 }, 0)).toEqual({ width: 1024, height: 1024 });
    // A square turned by 45° holds a square of side / √2.
    expect(straightenedSize({ width: 1024, height: 1024 }, 45)).toEqual({ width: 724, height: 724 });
    expect(straightenedSize({ width: 1024, height: 1024 }, -45)).toEqual({ width: 724, height: 724 });
    // 200 × 100 at 45°: the short side limits, k = 100 / (300 / √2) ≈ 0.4714.
    expect(straightenedSize({ width: 200, height: 100 }, 45)).toEqual({ width: 94, height: 47 });
  });

  it("a small angle keeps the ratio of the image", () => {
    const s = straightenedSize({ width: 1600, height: 900 }, 5);
    expect(s.width / s.height).toBeCloseTo(16 / 9, 2);
    expect(s.width).toBeLessThan(1600);
  });
});

describe("downscale", () => {
  const size = { width: 1024, height: 768 };

  it("a linked width sets the height, and never grows the image", () => {
    expect(downscaledSize(size, "width", 512, true, size)).toEqual({ width: 512, height: 384 });
    expect(downscaledSize(size, "height", 3000, true, size)).toEqual({ width: 1024, height: 768 });
    expect(downscaledSize(size, "width", 0, true, size)).toEqual({ width: 1, height: 1 });
  });

  it("an unlinked side keeps the other one", () => {
    expect(downscaledSize(size, "width", 500, false, { width: 1024, height: 600 })).toEqual({
      width: 500,
      height: 600,
    });
  });

  it("percentages scale both sides", () => {
    expect(percentSize(size, 25)).toEqual({ width: 256, height: 192 });
    expect(percentSize(size, 75)).toEqual({ width: 768, height: 576 });
  });
});

describe("zoom", () => {
  it("steps up and down, within bounds", () => {
    expect(zoomIn(1)).toBe(1.5);
    expect(zoomIn(0.8)).toBe(1);
    expect(zoomOut(1)).toBe(0.75);
    expect(zoomIn(4)).toBe(4);
    expect(zoomOut(0.1)).toBe(0.1);
  });

  it("fit shows the whole image, never above 100 %", () => {
    expect(fitZoom({ width: 2000, height: 1000 }, { width: 1000, height: 800 })).toBe(0.5);
    expect(fitZoom({ width: 200, height: 100 }, { width: 1000, height: 800 })).toBe(1);
  });
});
