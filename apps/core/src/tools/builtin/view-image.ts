// SPDX-License-Identifier: MIT
/** apps/core/src/tools/builtin/view-image.ts — `view_image`, offered to every run: the loop shows the model an image of the sandbox, a page capture or an image of the conversation. */
import type { Dict } from "@elpis/common";
import type { Executeur } from "@elpis/db";
import { imageView } from "@elpis/images";
import { parseToolArguments } from "@elpis/mcp-tools";

import { ImageError } from "../../images/base";
import { attachedImages, IMAGE_ARGUMENT, LAST_IMAGE, namedImage } from "../../images/source";
import type { OutilIntegre } from "../catalogue";
import { viewImageArgumentsSchema } from "./image-arguments-schema";
import { checkBuiltinArguments } from "./published-arguments";

export const VIEW_IMAGE = "view_image";

export const VIEW_DEFINITION: Dict = {
  type: "function",
  function: {
    name: VIEW_IMAGE,
    description:
      "Look at an image yourself: photo, scan, chart, page screenshot. It is shown to you right after " +
      "the call. Use it before any OCR or image script.",
    parameters: {
      type: "object",
      properties: { image: { type: "string", description: IMAGE_ARGUMENT } },
    },
  },
};

checkBuiltinArguments(VIEW_DEFINITION, viewImageArgumentsSchema);

const refusal = (error: string): string => JSON.stringify({ ok: false, error });

export function buildViewImageTool(o: {
  readonly base: Executeur;
  readonly userId: number;
  readonly chatId: string | null;
  readonly messages: readonly Dict[];
}): Record<string, OutilIntegre> {
  const attached = attachedImages(o.messages);
  const tool: OutilIntegre = {
    definition: VIEW_DEFINITION,
    readOnly: true,
    handler: async (raw, call) => {
      const parsed = parseToolArguments(VIEW_IMAGE, viewImageArgumentsSchema, raw);
      if (!parsed.ok) return JSON.stringify(parsed.refusal);
      if (!call?.show)
        return refusal(
          "The current model is not known to see images. Tell the user, or read the text by OCR.",
        );
      const name = parsed.value.image.trim() || LAST_IMAGE;
      try {
        const { bytes } = await namedImage({ ...o, attached }, name);
        const { jpeg, width, height, reduced } = await imageView(bytes);
        call.show(`Image you asked to see: ${name}`, jpeg);
        return JSON.stringify({
          ok: true,
          width,
          height,
          note: reduced
            ? "Shown to you below, reduced. For a detail, crop it to a new file and view that file."
            : "Shown to you below.",
        });
      } catch (e) {
        if (!(e instanceof ImageError)) throw e;
        return refusal(e.message);
      }
    },
  };
  return { [VIEW_IMAGE]: tool };
}
