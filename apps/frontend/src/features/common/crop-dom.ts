// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/common/crop-dom.ts — bounded decoding of the chosen image, drawing of the crop on a canvas and the output file (PNG or WebP). */
import {
  hasTransparency,
  clampDecodeSize,
  DECODE_MAX_SIDE,
  outputName,
  transformFor,
  outputType,
} from "./crop";
import type { Dimensions, CropState } from "./crop";
import { t } from "../../platform/i18n";

export interface DecodedImage {
  readonly source: CanvasImageSource;
  readonly dimensions: Dimensions;
}

/** Maximum weight of the chosen file, before any decoding. */
const MAX_FILE_BYTES = 40 * 1024 * 1024;

export class CropError extends Error {}

/** Image ready to draw (EXIF applied by the browser); the temporary address is released in every case. */
async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return img;
  } catch {
    throw new CropError(t("common:crop.errors.unreadable"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Decodes the file then reduces it to `max` px per side at most, to bound the memory of the next steps. */
export async function decodeImage(file: Blob, max: number = DECODE_MAX_SIDE): Promise<DecodedImage> {
  if (file.size > MAX_FILE_BYTES) throw new CropError(t("common:crop.errors.too_large"));
  const img = await loadImage(file);
  const original = { width: img.naturalWidth, height: img.naturalHeight };
  if (!original.width || !original.height) throw new CropError(t("common:crop.errors.no_size"));
  const dimensions = clampDecodeSize(original, max);
  if (dimensions.width === original.width && dimensions.height === original.height)
    return { source: img, dimensions };
  const reduced = document.createElement("canvas");
  reduced.width = dimensions.width;
  reduced.height = dimensions.height;
  const ctx = reduced.getContext("2d");
  if (!ctx) throw new CropError(t("common:crop.errors.no_canvas"));
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, dimensions.width, dimensions.height);
  return { source: reduced, dimensions };
}

/** Draws the cropped image on a square canvas of `side` px whose frame takes `frameOnCanvas` px in the center. */
export function drawCrop(
  ctx: CanvasRenderingContext2D,
  image: DecodedImage,
  state: CropState,
  side: number,
  frameOnCanvas: number = side,
): void {
  const transform = transformFor(state, side, frameOnCanvas);
  const { width, height } = image.dimensions;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, side, side);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(transform.tx, transform.ty);
  ctx.rotate(transform.angle);
  ctx.scale(transform.scale, transform.scale);
  ctx.drawImage(image.source, -width / 2, -height / 2, width, height);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function toBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new CropError(t("common:crop.errors.export_failed")))),
      type,
      0.92,
    );
  });
}

/** Square file of `side` px: PNG if transparency remains, WebP otherwise (PNG if the browser does not encode WebP). */
export async function exportCrop(
  image: DecodedImage,
  state: CropState,
  side: number,
  base: string,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new CropError(t("common:crop.errors.no_canvas"));
  drawCrop(ctx, image, state, side);
  const transparent = hasTransparency(ctx.getImageData(0, 0, side, side).data);
  const blob = await toBlob(canvas, outputType(transparent));
  return new File([blob], outputName(blob.type, base), { type: blob.type || "image/png" });
}

/** Drawing on the next animation frame; returns what cancels it. */
export function scheduleDraw(f: () => void): () => void {
  const id = requestAnimationFrame(f);
  return () => cancelAnimationFrame(id);
}

export function pixelDensity(): number {
  return window.devicePixelRatio || 1;
}

export function activeElement(): HTMLElement | null {
  return document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

/** Keyboard listening in capture on the window, before the document's listeners; returns what removes it. */
export function listenWindowKeys(f: (ev: KeyboardEvent) => void): () => void {
  window.addEventListener("keydown", f, true);
  return () => window.removeEventListener("keydown", f, true);
}
