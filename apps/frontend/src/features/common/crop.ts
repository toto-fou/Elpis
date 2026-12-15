// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/crop.ts — computations for cropping an image in a square frame (zoom, pan, quarter turn, fit, fill) and the output format, without the DOM. */

export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

type QuarterTurn = 0 | 90 | 180 | 270;

/** Image (decoded dimensions) in a frame of `frame` screen px: its center is at (x, y) from the frame's center, at `scale` screen px per image px. */
export interface CropState {
  readonly image: Dimensions;
  readonly frame: number;
  readonly rotation: QuarterTurn;
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

interface Transform {
  readonly tx: number;
  readonly ty: number;
  readonly angle: number;
  readonly scale: number;
}

type KeyAction =
  | { readonly type: "pan"; readonly dx: number; readonly dy: number }
  | { readonly type: "zoom"; readonly factor: number }
  | { readonly type: "cancel" };

type OutputType = "image/png" | "image/webp";

/** Maximum side of the image kept in memory: a larger photo is reduced first. */
export const DECODE_MAX_SIDE = 4096;
/** Side of the image sent, in pixels. */
export const OUTPUT_SIDE = 512;
/** Maximum zoom, as a multiple of the "Fill" scale. */
export const ZOOM_MAX = 8;
export const ZOOM_STEP = 1.1;
const PAN_STEP = 10;
const PAN_STEP_LARGE = 50;

const limit = (v: number, slack: number): number => Math.min(slack, Math.max(-slack, v)) + 0;

export function clampDecodeSize(d: Dimensions, max: number = DECODE_MAX_SIDE): Dimensions {
  const side = Math.max(d.width, d.height);
  if (side <= max) return { width: d.width, height: d.height };
  const k = max / side;
  return {
    width: Math.max(1, Math.round(d.width * k)),
    height: Math.max(1, Math.round(d.height * k)),
  };
}

function rotatedDimensions(e: Pick<CropState, "image" | "rotation">): Dimensions {
  return e.rotation % 180 === 0 ? e.image : { width: e.image.height, height: e.image.width };
}

/** Scale at which the image covers the whole frame. */
export function fillScale(e: Pick<CropState, "image" | "rotation" | "frame">): number {
  const d = rotatedDimensions(e);
  return Math.max(e.frame / d.width, e.frame / d.height);
}

/** Scale at which the whole image fits in the frame. */
function fitScale(e: Pick<CropState, "image" | "rotation" | "frame">): number {
  const d = rotatedDimensions(e);
  return Math.min(e.frame / d.width, e.frame / d.height);
}

export function zoomBounds(e: Pick<CropState, "image" | "rotation" | "frame">): {
  min: number;
  max: number;
} {
  return { min: fitScale(e), max: fillScale(e) * ZOOM_MAX };
}

/** Scale brought within its bounds; on each axis, the image covers the frame if it exceeds it, stays inside otherwise. */
export function clampState(e: CropState): CropState {
  const { min, max } = zoomBounds(e);
  const scale = Math.min(max, Math.max(min, e.scale));
  const d = rotatedDimensions(e);
  const slackX = Math.abs(d.width * scale - e.frame) / 2;
  const slackY = Math.abs(d.height * scale - e.frame) / 2;
  return { ...e, scale, x: limit(e.x, slackX), y: limit(e.y, slackY) };
}

export function fill(e: CropState): CropState {
  return clampState({ ...e, scale: fillScale(e), x: 0, y: 0 });
}

export function fit(e: CropState): CropState {
  return clampState({ ...e, scale: fitScale(e), x: 0, y: 0 });
}

/** Opening state: frame covered, image centered, no rotation. */
export function initialState(image: Dimensions, frame: number): CropState {
  return fill({ image, frame, rotation: 0, scale: 1, x: 0, y: 0 });
}

/** Zoom around a focus (relative to the frame's center): the image point under the focus stays in place. */
export function zoomAt(e: CropState, scale: number, focus: Point = { x: 0, y: 0 }): CropState {
  const { min, max } = zoomBounds(e);
  const target = Math.min(max, Math.max(min, scale));
  const k = target / e.scale;
  return clampState({
    ...e,
    scale: target,
    x: focus.x + (e.x - focus.x) * k,
    y: focus.y + (e.y - focus.y) * k,
  });
}

export function zoomBy(e: CropState, factor: number, focus?: Point): CropState {
  return zoomAt(e, e.scale * factor, focus);
}

export function pan(e: CropState, dx: number, dy: number): CropState {
  return clampState({ ...e, x: e.x + dx, y: e.y + dy });
}

/** Quarter turn around the frame's center (1: clockwise, -1: counterclockwise). */
export function rotate(e: CropState, direction: 1 | -1): CropState {
  const rotation = ((((e.rotation + 90 * direction) % 360) + 360) % 360) as QuarterTurn;
  const x = direction === 1 ? -e.y : e.y;
  const y = direction === 1 ? e.x : -e.x;
  return clampState({ ...e, rotation, x, y });
}

/** Position of the zoom slider, from 0 to 1, on a logarithmic scale between the bounds. */
export function zoomLevel(e: CropState): number {
  const { min, max } = zoomBounds(e);
  if (max <= min) return 0;
  return Math.min(1, Math.max(0, Math.log(e.scale / min) / Math.log(max / min)));
}

export function scaleForLevel(e: CropState, level: number): number {
  const { min, max } = zoomBounds(e);
  return min * Math.pow(max / min, Math.min(1, Math.max(0, level)));
}

/** Drawing on a square canvas of `side` px centered on the frame, which takes `frameOnCanvas` px there: translation, rotation, then scale. */
export function transformFor(e: CropState, side: number, frameOnCanvas: number = side): Transform {
  const k = frameOnCanvas / e.frame;
  return {
    tx: side / 2 + e.x * k,
    ty: side / 2 + e.y * k,
    angle: (e.rotation * Math.PI) / 180,
    scale: e.scale * k,
  };
}

/** Keys of the dialog: arrows (Shift: large step), + and - to zoom, Escape to cancel. */
export function keyAction(key: string, shift: boolean): KeyAction | null {
  const step = shift ? PAN_STEP_LARGE : PAN_STEP;
  switch (key) {
    case "ArrowLeft":
      return { type: "pan", dx: -step, dy: 0 };
    case "ArrowRight":
      return { type: "pan", dx: step, dy: 0 };
    case "ArrowUp":
      return { type: "pan", dx: 0, dy: -step };
    case "ArrowDown":
      return { type: "pan", dx: 0, dy: step };
    case "+":
    case "=":
      return { type: "zoom", factor: ZOOM_STEP };
    case "-":
    case "_":
      return { type: "zoom", factor: 1 / ZOOM_STEP };
    case "Escape":
      return { type: "cancel" };
    default:
      return null;
  }
}

/** True if an RGBA pixel is not fully opaque. */
export function hasTransparency(rgba: ArrayLike<number>): boolean {
  for (let i = 3; i < rgba.length; i += 4) if ((rgba[i] ?? 255) < 255) return true;
  return false;
}

/** PNG if the image keeps transparency (empty areas of the frame included), WebP otherwise. */
export function outputType(transparent: boolean): OutputType {
  return transparent ? "image/png" : "image/webp";
}

export function outputName(type: string, base: string): string {
  const ext = type === "image/webp" ? "webp" : type === "image/jpeg" ? "jpg" : "png";
  return `${base}.${ext}`;
}
