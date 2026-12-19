// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/picture.ts — the pixels of a stored image, from its fetched bytes, or the text to show when they cannot be read. */
import type { StoredImage } from "@elpis/contracts";

import { failureMessage } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { CropError, decodeImage } from "../../common/crop-dom";
import type { DecodedImage } from "../../common/crop-dom";

/** `silent`: the session ended, its guard already speaks. */
export type LoadedPicture =
  | { readonly type: "ok"; readonly picture: DecodedImage }
  | { readonly type: "failed"; readonly message: string }
  | { readonly type: "silent" };

export async function loadPicture(
  image: StoredImage,
  fetched: Promise<ApiResult<Blob>>,
): Promise<LoadedPicture> {
  const bytes = await fetched;
  if (bytes.type !== "ok") {
    const message = failureMessage(bytes, t("studio:editor.load_failed"));
    return message === null ? { type: "silent" } : { type: "failed", message };
  }
  try {
    // No weight limit: the server already bounds what it stores.
    return { type: "ok", picture: await decodeImage(bytes.value, Infinity) };
  } catch (e) {
    if (!(e instanceof CropError)) throw e;
    log.warn("[studio] image not decodable:", image.id, e.message);
    return { type: "failed", message: t("studio:editor.load_failed") };
  }
}
