// SPDX-License-Identifier: MIT
/** apps/core/src/images/upload.ts — an image the account sends (a local retouch saved as a version of an original, or an import): decoded and bounded, stored with its thumbnail like a generated image. */
import type { imageUploadBodySchema, StoredImage as ImageItem } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { normalizeUpload, UPLOAD_MAX_BYTES } from "@elpis/images";
import type { z } from "zod";

import { dataUrlBytes, ImageError, httpErrorOf } from "./base";
import { getImage, itemsByIds, requestsOf, rootOf, saveImages } from "./magasin";
import type { ImageLineage } from "./magasin";

/** JSON body of an upload: the data URL of the largest image, and room for the other fields. */
export const UPLOAD_BODY_MAX = Math.ceil(UPLOAD_MAX_BYTES / 3) * 4 + 64 * 1024;

/** Stores an upload: with `parent_id` (an image of the account) a saved version of its original, with the original's conversation, prompt and model unless a prompt is given, and the requests of the image it was made from; without, an imported original; `null` when the account has no image `parent_id`. */
export async function storeUpload(
  base: Base,
  uid: number,
  body: z.output<typeof imageUploadBodySchema>,
  keep: number,
): Promise<ImageItem | null> {
  const root = body.parent_id === undefined ? null : await rootOf(base, uid, body.parent_id);
  if (body.parent_id !== undefined && root === null) return null;
  const parent = body.parent_id === undefined ? null : await getImage(base, uid, body.parent_id);
  let image: Awaited<ReturnType<typeof normalizeUpload>>;
  try {
    image = await normalizeUpload(dataUrlBytes(body.image, UPLOAD_MAX_BYTES, "Image"));
  } catch (e) {
    if (e instanceof ImageError) throw httpErrorOf(e);
    throw e;
  }
  const lineage: ImageLineage =
    root === null
      ? { parentId: null, source: "imported", pending: false }
      : { parentId: root.id, source: "edited", pending: false };
  const refs = await saveImages(base, uid, root?.chat_id ?? null, body.prompt ?? root?.prompt ?? "", {
    model: root?.model ?? "",
    params: parent === null ? {} : { requests: requestsOf(parent) },
    results: [{ ...image, seed: null, revisedPrompt: "", extra: {} }],
    keep,
    lineage,
  });
  const [item] = await itemsByIds(
    base,
    uid,
    refs.map((r) => r.id),
  );
  if (item === undefined) throw new Error("[images] upload: the stored row cannot be read back");
  return item;
}
