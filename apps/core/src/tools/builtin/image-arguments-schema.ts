// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/image-arguments-schema.ts — what `generate_image` accepts from the model, as its definition publishes it; the count is bounded by the handler (per-turn budget), not here. */
import { choice, integer, text } from "@elpis/mcp-tools";
import { z } from "zod";

import { RATIOS } from "../../images/config";

export const generateImageArgumentsSchema = z.object({
  prompt: text(),
  aspect_ratio: choice(...RATIOS)
    .nullish()
    .transform((v) => v ?? "1:1"),
  n: integer()
    .nullish()
    .transform((v) => v ?? 1),
  ref_image_id: text().nullish(),
});
export type GenerateImageArguments = z.output<typeof generateImageArgumentsSchema>;
