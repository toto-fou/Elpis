// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/zone.ts — the zone of an AI edit: shapes in image pixels, rasterized into a mask (white = repaint, black = keep), enlarged to cover the element's edges. */
import type { Dimensions, Point } from "../../common/crop";
import type { Rect } from "./geometry";

export const ZONE_MODES = ["rectangle", "lasso", "brush", "eraser"] as const;
export type ZoneMode = (typeof ZONE_MODES)[number];

/** Rectangles and lassos add to the zone; a stroke adds (brush) or removes (eraser). */
export type ZoneShape =
  | { readonly kind: "rectangle"; readonly rect: Rect }
  | { readonly kind: "lasso"; readonly points: readonly Point[] }
  | {
      readonly kind: "stroke";
      readonly points: readonly Point[];
      readonly radius: number;
      readonly erase: boolean;
    };

/** Enlargement of the zone: 2 % of the image's short side, at least one pixel. */
export function maskMargin(size: Dimensions): number {
  return Math.max(1, Math.round(0.02 * Math.min(size.width, size.height)));
}

/** Cheap check for the "Create" button; the export checks the pixels. */
export function hasZone(shapes: readonly ZoneShape[]): boolean {
  return shapes.some((s) => s.kind !== "stroke" || !s.erase);
}

function fillRect(mask: Uint8Array, size: Dimensions, r: Rect): void {
  const x0 = Math.max(0, Math.ceil(r.x - 0.5));
  const x1 = Math.min(size.width, Math.ceil(r.x + r.width - 0.5));
  const y0 = Math.max(0, Math.ceil(r.y - 0.5));
  const y1 = Math.min(size.height, Math.ceil(r.y + r.height - 0.5));
  for (let y = y0; y < y1; y++) mask.fill(1, y * size.width + x0, y * size.width + Math.max(x0, x1));
}

/** Even-odd scanline fill, sampled at pixel centres. */
function fillPolygon(mask: Uint8Array, size: Dimensions, points: readonly Point[]): void {
  if (points.length < 3) return;
  const ys = points.map((p) => p.y);
  const yStart = Math.max(0, Math.floor(Math.min(...ys)));
  const yEnd = Math.min(size.height, Math.ceil(Math.max(...ys)));
  for (let y = yStart; y < yEnd; y++) {
    const yc = y + 0.5;
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i] as Point;
      const q = points[(i + 1) % points.length] as Point;
      if (p.y <= yc !== q.y <= yc) xs.push(p.x + ((yc - p.y) * (q.x - p.x)) / (q.y - p.y));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.ceil((xs[k] as number) - 0.5));
      const x1 = Math.min(size.width, Math.ceil((xs[k + 1] as number) - 0.5));
      if (x1 > x0) mask.fill(1, y * size.width + x0, y * size.width + x1);
    }
  }
}

function segmentDistance2(px: number, py: number, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
  const ex = px - (a.x + t * dx);
  const ey = py - (a.y + t * dy);
  return ex * ex + ey * ey;
}

function paintStroke(mask: Uint8Array, size: Dimensions, s: Extract<ZoneShape, { kind: "stroke" }>): void {
  const value = s.erase ? 0 : 1;
  const r2 = s.radius * s.radius;
  const segments = Math.max(1, s.points.length - 1);
  for (let i = 0; i < segments && i < s.points.length; i++) {
    const a = s.points[i] as Point;
    const b = s.points[i + 1] ?? a;
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - s.radius));
    const x1 = Math.min(size.width, Math.ceil(Math.max(a.x, b.x) + s.radius));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - s.radius));
    const y1 = Math.min(size.height, Math.ceil(Math.max(a.y, b.y) + s.radius));
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++)
        if (segmentDistance2(x + 0.5, y + 0.5, a, b) <= r2) mask[y * size.width + x] = value;
  }
}

/** One byte per pixel, 1 inside the zone, shapes applied in order. */
export function rasterizeZone(shapes: readonly ZoneShape[], size: Dimensions): Uint8Array {
  const mask = new Uint8Array(size.width * size.height);
  for (const s of shapes) {
    if (s.kind === "rectangle") fillRect(mask, size, s.rect);
    else if (s.kind === "lasso") fillPolygon(mask, size, s.points);
    else paintStroke(mask, size, s);
  }
  return mask;
}

/** One pass of a square dilation along rows (`stride` 1) or columns (`stride` width), with a running count. */
function dilatePass(
  src: Uint8Array,
  lines: number,
  length: number,
  step: number,
  stride: number,
  r: number,
): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let line = 0; line < lines; line++) {
    const base = line * step;
    let count = 0;
    for (let i = 0; i <= Math.min(r, length - 1); i++) count += src[base + i * stride] ?? 0;
    for (let i = 0; i < length; i++) {
      out[base + i * stride] = count > 0 ? 1 : 0;
      if (i + r + 1 < length) count += src[base + (i + r + 1) * stride] ?? 0;
      if (i - r >= 0) count -= src[base + (i - r) * stride] ?? 0;
    }
  }
  return out;
}

/** Every pixel within `radius` (square neighbourhood) of the zone joins it. */
export function dilate(mask: Uint8Array, size: Dimensions, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  const rows = dilatePass(mask, size.height, size.width, size.width, 1, radius);
  return dilatePass(rows, size.width, size.height, 1, size.width, radius);
}

/** The mask sent to the engine, as opaque RGBA at the image's resolution: white = repaint, black = keep. */
export function zoneMaskPixels(
  shapes: readonly ZoneShape[],
  size: Dimensions,
): Uint8ClampedArray<ArrayBuffer> | null {
  const zone = dilate(rasterizeZone(shapes, size), size, maskMargin(size));
  if (!zone.includes(1)) return null;
  const rgba = new Uint8ClampedArray(zone.length * 4);
  for (let i = 0; i < zone.length; i++) {
    const v = zone[i] === 1 ? 255 : 0;
    rgba[i * 4] = v;
    rgba[i * 4 + 1] = v;
    rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** The zone drawn on an image of `from` pixels, on the same image at `to` pixels. */
export function scaleZone(shapes: readonly ZoneShape[], from: Dimensions, to: Dimensions): ZoneShape[] {
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  const point = (p: Point): Point => ({ x: p.x * sx, y: p.y * sy });
  return shapes.map((s) => {
    if (s.kind === "rectangle")
      return {
        kind: "rectangle",
        rect: { x: s.rect.x * sx, y: s.rect.y * sy, width: s.rect.width * sx, height: s.rect.height * sy },
      };
    if (s.kind === "lasso") return { kind: "lasso", points: s.points.map(point) };
    return { ...s, points: s.points.map(point), radius: s.radius * Math.sqrt(sx * sy) };
  });
}
