// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/image-arguments-schema.ts — what the image tools accept from the model, as their definitions publish it; the count is bounded by the handler (per-turn budget), not here. */
import { integer, text } from "@elpis/mcp-tools";
import { z } from "zod";

const image = text()
  .nullish()
  .transform((v) => v ?? "");

export const generateImageArgumentsSchema = z.object({
  prompt: text(),
  n: integer()
    .nullish()
    .transform((v) => v ?? 1),
});

export const editImageArgumentsSchema = z.object({ prompt: text(), image });

export const viewImageArgumentsSchema = z.object({
  image,
  pages: text()
    .nullish()
    .transform((v) => v ?? ""),
});
