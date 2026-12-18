// SPDX-License-Identifier: MIT
/** apps/core/src/images/edit.ts — AI edit of an image of the account (an instruction, alone or on a painted zone): the engine's features, the source and the mask checked, the variants stored as pending versions of the original. */
import { readFileSync } from "node:fs";

import { HttpError } from "@elpis/common";
import type { imageEditBodySchema } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { prepareMask, prepareSource, SOURCE_MAX_BYTES, UPLOAD_MAX_BYTES } from "@elpis/images";
import type { z } from "zod";

import { dataUrlBytes } from "./base";
import { effectiveMaxN, features, sizeForSource } from "./config";
import { readEngineLimits } from "./engine-reply-schema";
import { checked, enhancerOf, openEngine } from "./job";
import type { ImageJob } from "./job";
import { getImage, purgePending, requestsOf, rootOf } from "./magasin";
import { buildRequest, capabilities } from "./service";

/** Strength of a zone edit: the zone is redrawn, the reference image keeps the rest. */
const MASK_STRENGTH = 0.95;

/** The checks of an edit and its request; `null` when the account has no such image; an `HttpError` otherwise. */
export async function prepareEdit(
  base: Base,
  uid: number,
  imageId: string,
  body: z.output<typeof imageEditBodySchema>,
): Promise<ImageJob | null> {
  const cfg = await openEngine(base, uid);
  const image = await getImage(base, uid, imageId);
  const root = image === null ? null : await rootOf(base, uid, image.id);
  if (image === null || root === null) return null;
  await purgePending(base, uid);
  return checked("edit", async () => {
    const caps = await capabilities(cfg);
    const can = features(cfg, caps);
    if (body.mask === undefined ? !can.edit : !can.mask)
      throw new HttpError(409, {
        code: "unsupported",
        message:
          body.mask === undefined
            ? "This image engine cannot edit an image from an instruction."
            : "This image engine cannot repaint a zone.",
      });
    const limits = readEngineLimits(caps);
    const [width, height] = sizeForSource(cfg, limits, image.width, image.height);
    const n = Math.min(body.n, effectiveMaxN(cfg), limits.max_batch_count || body.n);
    const req = await buildRequest(cfg, body.prompt, { size: `${width}x${height}`, n }, caps);
    req.initImage = await prepareSource(readFileSync(image.path), width, height, UPLOAD_MAX_BYTES);
    req.editMode = "ref";
    if (body.mask !== undefined) {
      const form = cfg.provider === "openai" ? "alpha" : "gray";
      const mask = dataUrlBytes(body.mask, SOURCE_MAX_BYTES, "Mask");
      req.maskImage = await prepareMask(mask, width, height, form);
      req.strength = MASK_STRENGTH;
    }
    return {
      base,
      uid,
      cfg,
      caps,
      req,
      prompt: body.prompt,
      enhancer: await enhancerOf(base, uid, cfg, body.enhance),
      earlier: requestsOf(image),
      chatId: root.chat_id,
      lineage: { parentId: root.id, source: "edited", pending: true },
    };
  });
}
