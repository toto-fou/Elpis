// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/office/pictures.ts — pictures as an Office file can hold them: as they are when they fit, made anew when they are turned, heavy or in a format Office lacks. */
import { dimensionsImage, IMAGE_FORMATS, imageView, ImageError, sniffMime } from "@elpis/images";
import type { Picture } from "@elpis/office";

/** Above this, a picture weighs more than what a page shows of it. */
const HEAVY = 2 * 1024 * 1024;
/** Above this, a PNG or a GIF is not decoded to draw the pages it stands on. */
const PIXELS_MOST = 40_000_000;
const EXTENSIONS: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpeg" };
/** The Exif tag of a photograph to turn, which Office does not read. */
const TURNED =
  // eslint-disable-next-line no-control-regex -- bytes of a binary format
  /Exif\0\0[^]*?(?:\x01\x12\0\x03\0\0\0\x01\0[\x02-\x08]|\x12\x01\x03\0\x01\0\0\0[\x02-\x08]\0)/u;

/** A picture ready to be placed, or why it cannot be. */
export async function toPicture(data: Buffer): Promise<Picture | string> {
  const head = data.toString("latin1", 0, 65_536);
  if (/^GIF8[79]a/u.test(head)) {
    const [width, height] = data.length < 10 ? [0, 0] : [data.readUInt16LE(6), data.readUInt16LE(8)];
    if (width * height > PIXELS_MOST) return "is too large";
    return width && height ? { bytes: data, extension: "gif", width, height } : "cannot be read";
  }
  const mime = sniffMime(data);
  if (mime === null) return "is not a PNG, JPEG, GIF or WebP file";
  const own = EXTENSIONS[mime];
  const isReady = own !== undefined && data.length <= HEAVY && !TURNED.test(head);
  try {
    const bytes = isReady ? data : (await imageView(data)).jpeg;
    const [width, height] = dimensionsImage(bytes, IMAGE_FORMATS) ?? [0, 0];
    if (isReady && own === "png" && width * height > PIXELS_MOST) return "is too large";
    return width > 0 ? { bytes, extension: isReady ? own : "jpeg", width, height } : "cannot be read";
  } catch (error) {
    if (error instanceof ImageError) return error.status === 413 ? "is too large" : "cannot be read";
    throw error;
  }
}
