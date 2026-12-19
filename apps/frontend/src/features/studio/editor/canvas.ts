// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/canvas.ts — native canvas side of the editor: render the operations at full resolution, draw the preview, encode PNG. */
import { markRaw } from "vue";

import type { Dimensions } from "../../common/crop";
import { adjustPixels, planOperation } from "./operations";
import type { Adjustments, EditOperation, Matrix } from "./operations";

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function createSurface(size: Dimensions): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  return markRaw(canvas);
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("[studio] canvas 2D context unavailable");
  return ctx;
}

function adjustSurface(ctx: CanvasRenderingContext2D, size: Dimensions, adjustments: Adjustments): void {
  const pixels = ctx.getImageData(0, 0, size.width, size.height);
  adjustPixels(pixels.data, adjustments);
  ctx.putImageData(pixels, 0, 0);
}

function drawPlanned(
  target: HTMLCanvasElement,
  source: CanvasImageSource,
  scale: number,
  matrix: Matrix,
): void {
  const ctx = context2d(target);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.transform(...matrix);
  ctx.drawImage(source, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/** The image after every operation, at full resolution. */
export function renderOperations(
  source: CanvasImageSource,
  size: Dimensions,
  ops: readonly EditOperation[],
): HTMLCanvasElement {
  let out = createSurface(size);
  drawPlanned(out, source, 1, IDENTITY);
  let outSize = size;
  for (const op of ops) {
    const plan = planOperation(op, outSize);
    const next = createSurface(plan.size);
    drawPlanned(next, out, 1, plan.matrix);
    if (plan.adjustments) adjustSurface(context2d(next), plan.size, plan.adjustments);
    out = next;
    outSize = plan.size;
  }
  return out;
}

/** What the scene shows: `source` with the pending retouch of the open tool, scaled to the canvas's own pixels. */
export function drawPreview(
  target: HTMLCanvasElement,
  source: CanvasImageSource,
  size: Dimensions,
  pending: EditOperation | null,
): void {
  const plan = pending ? planOperation(pending, size) : null;
  const shown = plan?.size ?? size;
  drawPlanned(target, source, target.width / shown.width, plan?.matrix ?? IDENTITY);
  if (plan?.adjustments)
    adjustSurface(context2d(target), { width: target.width, height: target.height }, plan.adjustments);
}

export function pngDataUrl(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL("image/png");
}

/** PNG data URL of RGBA pixels. */
export function encodePixels(rgba: Uint8ClampedArray<ArrayBuffer>, size: Dimensions): string {
  const canvas = createSurface(size);
  context2d(canvas).putImageData(new ImageData(rgba, size.width, size.height), 0, 0);
  return pngDataUrl(canvas);
}
