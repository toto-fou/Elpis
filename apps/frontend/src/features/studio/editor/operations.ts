// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/operations.ts — local retouches as a list of operations: each one's output size and canvas transform, colour adjustments as pixel maths. */
import { roundRect, rotatedSize, straightenedSize } from "./geometry";
import type { Dimensions } from "../../common/crop";
import type { Rect } from "./geometry";

/** Each value from −100 to 100; 0 leaves the image as it is. */
export interface Adjustments {
  readonly brightness: number;
  readonly contrast: number;
  readonly saturation: number;
}

export const NEUTRAL_ADJUSTMENTS: Adjustments = { brightness: 0, contrast: 0, saturation: 0 };

export type EditOperation =
  | { readonly kind: "crop"; readonly rect: Rect }
  | { readonly kind: "rotate"; readonly turn: 1 | -1 }
  | { readonly kind: "flip"; readonly axis: "horizontal" | "vertical" }
  | { readonly kind: "straighten"; readonly degrees: number }
  | { readonly kind: "adjust"; readonly adjustments: Adjustments }
  | { readonly kind: "resize"; readonly size: Dimensions };

/** Canvas transform `(a, b, c, d, e, f)`: a source point (x, y) lands at (a·x + c·y + e, b·x + d·y + f). */
export type Matrix = readonly [number, number, number, number, number, number];

interface OperationPlan {
  readonly size: Dimensions;
  readonly matrix: Matrix;
  /** Pixel pass after the transform. */
  readonly adjustments: Adjustments | null;
}

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function straightenPlan(size: Dimensions, degrees: number): OperationPlan {
  const out = straightenedSize(size, degrees);
  const a = (degrees * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = size.width / 2;
  const cy = size.height / 2;
  return {
    size: out,
    matrix: [cos, sin, -sin, cos, out.width / 2 - cos * cx + sin * cy, out.height / 2 - sin * cx - cos * cy],
    adjustments: null,
  };
}

/** Output size and transform of one operation applied to an image of `size`. */
export function planOperation(op: EditOperation, size: Dimensions): OperationPlan {
  switch (op.kind) {
    case "crop": {
      const r = roundRect(op.rect, size);
      return {
        size: { width: r.width, height: r.height },
        matrix: [1, 0, 0, 1, -r.x, -r.y],
        adjustments: null,
      };
    }
    case "rotate":
      return {
        size: rotatedSize(size),
        matrix: op.turn === 1 ? [0, 1, -1, 0, size.height, 0] : [0, -1, 1, 0, 0, size.width],
        adjustments: null,
      };
    case "flip":
      return {
        size,
        matrix: op.axis === "horizontal" ? [-1, 0, 0, 1, size.width, 0] : [1, 0, 0, -1, 0, size.height],
        adjustments: null,
      };
    case "straighten":
      return straightenPlan(size, op.degrees);
    case "adjust":
      return { size, matrix: IDENTITY, adjustments: op.adjustments };
    case "resize":
      return {
        size: op.size,
        matrix: [op.size.width / size.width, 0, 0, op.size.height / size.height, 0, 0],
        adjustments: null,
      };
    default: {
      const unknown: never = op;
      throw new Error(`[studio] unknown edit operation: ${JSON.stringify(unknown)}`);
    }
  }
}

export function sizeAfter(ops: readonly EditOperation[], size: Dimensions): Dimensions {
  return ops.reduce((s, op) => planOperation(op, s).size, size);
}

export function isNeutral(a: Adjustments): boolean {
  return a.brightness === 0 && a.contrast === 0 && a.saturation === 0;
}

const channel = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : v);

/** CSS `brightness() contrast() saturate()` in that order on RGBA pixels, alpha untouched; clamped after each step, as the filters are. */
export function adjustPixels(data: Uint8ClampedArray, a: Adjustments): void {
  const b = 1 + a.brightness / 100;
  const c = 1 + a.contrast / 100;
  const s = 1 + a.saturation / 100;
  for (let i = 0; i < data.length; i += 4) {
    let r = channel((data[i] ?? 0) * b);
    let g = channel((data[i + 1] ?? 0) * b);
    let bl = channel((data[i + 2] ?? 0) * b);
    r = channel((r - 127.5) * c + 127.5);
    g = channel((g - 127.5) * c + 127.5);
    bl = channel((bl - 127.5) * c + 127.5);
    data[i] = (0.213 + 0.787 * s) * r + (0.715 - 0.715 * s) * g + (0.072 - 0.072 * s) * bl;
    data[i + 1] = (0.213 - 0.213 * s) * r + (0.715 + 0.285 * s) * g + (0.072 - 0.072 * s) * bl;
    data[i + 2] = (0.213 - 0.213 * s) * r + (0.715 - 0.715 * s) * g + (0.072 + 0.928 * s) * bl;
  }
}
