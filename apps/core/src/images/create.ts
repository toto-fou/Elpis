// SPDX-License-Identifier: MIT
/** apps/core/src/images/create.ts — creation of images from the Studio: the account's right and the options checked, the images stored as originals without a conversation. */
import type { imageGenerateBodySchema } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import type { z } from "zod";

import { checked, enhancerOf, openEngine } from "./job";
import type { ImageJob } from "./job";
import { buildRequest, capabilities } from "./service";

/** The checks of a creation and its request; an `HttpError` when one fails. */
export async function prepareCreation(
  base: Base,
  uid: number,
  body: z.output<typeof imageGenerateBodySchema>,
): Promise<ImageJob> {
  const cfg = await openEngine(base, uid);
  return checked("creation", async () => {
    const caps = await capabilities(cfg);
    const { prompt, enhance, ...options } = body;
    return {
      base,
      uid,
      cfg,
      caps,
      req: await buildRequest(cfg, prompt, options, caps),
      prompt,
      enhancer: await enhancerOf(base, uid, cfg, enhance),
      earlier: null,
      chatId: null,
      lineage: { parentId: null, source: "generated", pending: false },
    };
  });
}
