// SPDX-License-Identifier: MIT
/** apps/frontend/test/studio/editor/operations.test.ts — where each retouch sends the image's pixels, the size it leaves, and the colour maths of "Adjust". */
import { describe, expect, it } from "vitest";

import { emptyHistory, record, redo, undo } from "../../../src/features/studio/editor/history";
import { adjustPixels, planOperation, sizeAfter } from "../../../src/features/studio/editor/operations";
import type { EditOperation, Matrix } from "../../../src/features/studio/editor/operations";

const SIZE = { width: 400, height: 200 };

/** The canvas definition of a transform: (x, y) → (a·x + c·y + e, b·x + d·y + f). */
function land(m: Matrix, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = m;
  return [a * x + c * y + e, b * x + d * y + f];
}

function close(p: [number, number], q: [number, number]): void {
  expect(p[0]).toBeCloseTo(q[0], 6);
  expect(p[1]).toBeCloseTo(q[1], 6);
}

describe("operation plans", () => {
  it("crop keeps the frame's pixels, from its corner", () => {
    const p = planOperation({ kind: "crop", rect: { x: 50.4, y: 20, width: 100, height: 80 } }, SIZE);
    expect(p.size).toEqual({ width: 100, height: 80 });
    close(land(p.matrix, 50, 20), [0, 0]);
  });

  it("a quarter turn right sends the top-left corner to the top-right", () => {
    const p = planOperation({ kind: "rotate", turn: 1 }, SIZE);
    expect(p.size).toEqual({ width: 200, height: 400 });
    close(land(p.matrix, 0, 0), [200, 0]);
    close(land(p.matrix, 400, 200), [0, 400]);
  });

  it("a quarter turn left sends the top-left corner to the bottom-left", () => {
    const p = planOperation({ kind: "rotate", turn: -1 }, SIZE);
    close(land(p.matrix, 0, 0), [0, 400]);
    close(land(p.matrix, 400, 0), [0, 0]);
  });

  it("mirror swaps left and right, flip swaps top and bottom", () => {
    close(land(planOperation({ kind: "flip", axis: "horizontal" }, SIZE).matrix, 0, 10), [400, 10]);
    close(land(planOperation({ kind: "flip", axis: "vertical" }, SIZE).matrix, 10, 0), [10, 200]);
  });

  it("straighten turns around the centre into the inner frame, clockwise for a positive angle", () => {
    const p = planOperation({ kind: "straighten", degrees: 10 }, SIZE);
    expect(p.size.width).toBeLessThan(400);
    close(land(p.matrix, 200, 100), [p.size.width / 2, p.size.height / 2]);
    // A point right of the centre moves down when turned clockwise (y grows downwards).
    const right = land(p.matrix, 300, 100);
    expect(right[1]).toBeGreaterThan(p.size.height / 2);
  });

  it("resize scales the far corner onto the new size", () => {
    const p = planOperation({ kind: "resize", size: { width: 100, height: 50 } }, SIZE);
    close(land(p.matrix, 400, 200), [100, 50]);
  });

  it("the size after a list follows every step", () => {
    const ops: EditOperation[] = [
      { kind: "rotate", turn: 1 },
      { kind: "crop", rect: { x: 0, y: 0, width: 150, height: 300 } },
      { kind: "resize", size: { width: 75, height: 150 } },
      { kind: "adjust", adjustments: { brightness: 10, contrast: 0, saturation: 0 } },
    ];
    expect(sizeAfter(ops, SIZE)).toEqual({ width: 75, height: 150 });
  });
});

describe("adjust pixels", () => {
  const pixel = (r: number, g: number, b: number, a = 255): Uint8ClampedArray =>
    new Uint8ClampedArray([r, g, b, a]);

  it("neutral values leave the pixel as it is", () => {
    const p = pixel(12, 130, 250, 77);
    adjustPixels(p, { brightness: 0, contrast: 0, saturation: 0 });
    expect([...p]).toEqual([12, 130, 250, 77]);
  });

  it("brightness multiplies, contrast spreads around the middle grey", () => {
    const p = pixel(100, 100, 100);
    adjustPixels(p, { brightness: 100, contrast: 0, saturation: 0 });
    expect([...p]).toEqual([200, 200, 200, 255]);
    const q = pixel(0, 255, 200);
    adjustPixels(q, { brightness: 0, contrast: -100, saturation: 0 });
    expect([...q]).toEqual([128, 128, 128, 255]);
  });

  it("each filter clamps before the next one, as CSS filters do", () => {
    const p = pixel(200, 200, 200);
    adjustPixels(p, { brightness: 100, contrast: -50, saturation: 0 });
    expect(p[0]).toBe(191);
  });

  it("no saturation turns a colour into its grey, alpha kept", () => {
    const p = pixel(255, 0, 0, 90);
    adjustPixels(p, { brightness: 0, contrast: 0, saturation: -100 });
    expect([...p]).toEqual([54, 54, 54, 90]);
  });
});

describe("history", () => {
  it("undo and redo walk the steps; a new step forgets the undone ones", () => {
    let h = record(record(emptyHistory<string>(), "a"), "b");
    h = undo(h);
    expect(h).toEqual({ done: ["a"], undone: ["b"] });
    expect(redo(h)).toEqual({ done: ["a", "b"], undone: [] });
    h = record(h, "c");
    expect(h).toEqual({ done: ["a", "c"], undone: [] });
    expect(undo(undo(undo(h)))).toEqual({ done: [], undone: ["a", "c"] });
    expect(redo(emptyHistory<string>())).toEqual({ done: [], undone: [] });
  });
});
