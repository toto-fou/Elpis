// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/image-arguments-schema.ts — what `generate_image` accepts from the model, as its definition publishes it; the count is bounded by the handler (per-turn budget), not here. */
import { integer, text } from "@elpis/mcp-tools";
import { z } from "zod";

export const generateImageArgumentsSchema = z.object({
  prompt: text(),
  n: integer()
    .nullish()
    .transform((v) => v ?? 1),
  ref_image_id: text().nullish(),
});
