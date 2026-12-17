// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/geometry.ts — image editor geometry: crop frame and ratios, straighten inner crop, rotation and downscale sizes, zoom steps. */

import type { Dimensions } from "../../common/crop";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const CROP_RATIOS = ["free", "original", "1:1", "4:3", "3:2", "16:9", "9:16"] as const;
export type CropRatio = (typeof CROP_RATIOS)[number];

/** Where a crop drag starts: an edge, a corner, or inside the frame. */
export type CropHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw" | "move";

/** Smallest crop side, in image pixels. */
const MIN_CROP = 8;

/** Width over height of a ratio; `null` for a free frame. */
export function cropRatioValue(ratio: CropRatio, original: Dimensions): number | null {
  if (ratio === "free") return null;
  if (ratio === "original") return original.width / original.height;
  const [w, h] = ratio.split(":").map(Number);
  return (w ?? 1) / (h ?? 1);
}

export function fullRect(size: Dimensions): Rect {
  return { x: 0, y: 0, width: size.width, height: size.height };
}

/** The largest frame of this ratio, centred in the image. */
export function fitRatio(bounds: Dimensions, ratio: number | null): Rect {
  if (ratio === null) return fullRect(bounds);
  const width = Math.min(bounds.width, bounds.height * ratio);
  const height = width / ratio;
  return { x: (bounds.width - width) / 2, y: (bounds.height - height) / 2, width, height };
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function dragFree(r: Rect, handle: CropHandle, dx: number, dy: number, b: Dimensions): Rect {
  let left = r.x;
  let top = r.y;
  let right = r.x + r.width;
  let bottom = r.y + r.height;
  if (handle.includes("w")) left = clamp(left + dx, 0, right - MIN_CROP);
  if (handle.includes("e")) right = clamp(right + dx, left + MIN_CROP, b.width);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - MIN_CROP);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + MIN_CROP, b.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** A corner drag at a fixed ratio: the opposite corner stays, the larger move sets the size. */
function dragCorner(r: Rect, handle: CropHandle, dx: number, dy: number, ratio: number, b: Dimensions): Rect {
  const east = handle.includes("e");
  const south = handle.includes("s");
  const anchorX = east ? r.x : r.x + r.width;
  const anchorY = south ? r.y : r.y + r.height;
  const wantW = r.width + (east ? dx : -dx);
  const wantH = r.height + (south ? dy : -dy);
  const maxW = Math.min(east ? b.width - anchorX : anchorX, (south ? b.height - anchorY : anchorY) * ratio);
  const minW = Math.max(MIN_CROP, MIN_CROP * ratio);
  const width = clamp(Math.max(wantW, wantH * ratio), Math.min(minW, maxW), maxW);
  const height = width / ratio;
  return { x: east ? anchorX : anchorX - width, y: south ? anchorY : anchorY - height, width, height };
}

/** An edge drag at a fixed ratio: the other side grows around the frame's centre line. */
function dragEdge(r: Rect, handle: CropHandle, dx: number, dy: number, ratio: number, b: Dimensions): Rect {
  const horizontal = handle === "e" || handle === "w";
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  if (horizontal) {
    const anchor = handle === "e" ? r.x : r.x + r.width;
    const room = handle === "e" ? b.width - anchor : anchor;
    const maxW = Math.min(room, 2 * Math.min(cy, b.height - cy) * ratio);
    const width = clamp(r.width + (handle === "e" ? dx : -dx), Math.min(MIN_CROP, maxW), maxW);
    const height = width / ratio;
    return { x: handle === "e" ? anchor : anchor - width, y: cy - height / 2, width, height };
  }
  const anchor = handle === "s" ? r.y : r.y + r.height;
  const room = handle === "s" ? b.height - anchor : anchor;
  const maxH = Math.min(room, (2 * Math.min(cx, b.width - cx)) / ratio);
  const height = clamp(r.height + (handle === "s" ? dy : -dy), Math.min(MIN_CROP, maxH), maxH);
  const width = height * ratio;
  return { x: cx - width / 2, y: handle === "s" ? anchor : anchor - height, width, height };
}

/** The frame after a drag of (dx, dy) image pixels from `start`, kept inside the image and at its ratio. */
export function dragCrop(
  start: Rect,
  handle: CropHandle,
  dx: number,
  dy: number,
  ratio: number | null,
  bounds: Dimensions,
): Rect {
  if (handle === "move") {
    return {
      ...start,
      x: clamp(start.x + dx, 0, bounds.width - start.width),
      y: clamp(start.y + dy, 0, bounds.height - start.height),
    };
  }
  if (ratio === null) return dragFree(start, handle, dx, dy, bounds);
  if (handle.length === 2) return dragCorner(start, handle, dx, dy, ratio, bounds);
  return dragEdge(start, handle, dx, dy, ratio, bounds);
}

/** The frame with a typed width or height, around its centre, inside the image; a fixed ratio sets the other side. */
export function resizeCrop(
  r: Rect,
  side: "width" | "height",
  value: number,
  ratio: number | null,
  b: Dimensions,
): Rect {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  let width = side === "width" ? value : ratio === null ? r.width : value * ratio;
  let height = side === "height" ? value : ratio === null ? r.height : value / ratio;
  const shrink = Math.min(1, b.width / width, b.height / height);
  width = Math.max(1, width * shrink);
  height = Math.max(1, height * shrink);
  return {
    x: clamp(cx - width / 2, 0, b.width - width),
    y: clamp(cy - height / 2, 0, b.height - height),
    width,
    height,
  };
}

/** Whole pixels inside the image, at least one pixel wide and high. */
export function roundRect(r: Rect, b: Dimensions): Rect {
  const x = clamp(Math.round(r.x), 0, b.width - 1);
  const y = clamp(Math.round(r.y), 0, b.height - 1);
  return {
    x,
    y,
    width: clamp(Math.round(r.width), 1, b.width - x),
    height: clamp(Math.round(r.height), 1, b.height - y),
  };
}

export function isFullRect(r: Rect, b: Dimensions): boolean {
  const n = roundRect(r, b);
  return n.x === 0 && n.y === 0 && n.width === b.width && n.height === b.height;
}

export function sameDimensions(a: Dimensions, b: Dimensions): boolean {
  return a.width === b.width && a.height === b.height;
}

export function rotatedSize(size: Dimensions): Dimensions {
  return { width: size.height, height: size.width };
}

/** Scale of the largest frame of the image's own ratio that fits inside it once turned by `degrees`. */
function straightenScale(size: Dimensions, degrees: number): number {
  const a = (Math.abs(degrees) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const { width: w, height: h } = size;
  return Math.min(w / (w * c + h * s), h / (w * s + h * c));
}

/** Dimensions of a straightened image: its inner frame, with no empty corner. */
export function straightenedSize(size: Dimensions, degrees: number): Dimensions {
  const k = straightenScale(size, degrees);
  return {
    width: Math.max(1, Math.floor(size.width * k)),
    height: Math.max(1, Math.floor(size.height * k)),
  };
}

/** A smaller size from a typed side; never larger than the image; a linked ratio sets the other side. */
export function downscaledSize(
  size: Dimensions,
  side: "width" | "height",
  value: number,
  linked: boolean,
  current: Dimensions,
): Dimensions {
  const v = Math.round(clamp(value, 1, side === "width" ? size.width : size.height));
  if (!linked)
    return side === "width" ? { width: v, height: current.height } : { width: current.width, height: v };
  if (side === "width") return { width: v, height: Math.max(1, Math.round((v * size.height) / size.width)) };
  return { width: Math.max(1, Math.round((v * size.width) / size.height)), height: v };
}

export function percentSize(size: Dimensions, percent: number): Dimensions {
  return {
    width: Math.max(1, Math.round((size.width * percent) / 100)),
    height: Math.max(1, Math.round((size.height * percent) / 100)),
  };
}

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 4;
const ZOOM_STEPS = [ZOOM_MIN, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, ZOOM_MAX] as const;

export function zoomIn(current: number): number {
  return ZOOM_STEPS.find((z) => z > current + 1e-3) ?? ZOOM_MAX;
}

export function zoomOut(current: number): number {
  return [...ZOOM_STEPS].reverse().find((z) => z < current - 1e-3) ?? ZOOM_MIN;
}

/** Zoom that shows the whole image in the available space, never above 100 %. */
export function fitZoom(image: Dimensions, available: Dimensions): number {
  if (available.width <= 0 || available.height <= 0) return 1;
  return clamp(Math.min(available.width / image.width, available.height / image.height, 1), ZOOM_MIN, 1);
}
