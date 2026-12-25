// SPDX-License-Identifier: MIT
/** apps/core/src/images/pages.ts — the pages of a document of the sandbox as one picture, drawn by the tool host, with what is wrong on them. */
import { bestEffort } from "@elpis/common";
import { UPLOAD_MAX_BYTES } from "@elpis/images";
import { z } from "zod";

import { fetchRelayedBytes } from "../relay/services";
import { ImageError } from "./base";

const DOCUMENT = /\.(?:docx|pptx|xlsx|pdf)$/iu;
export const isDocument = (name: string): boolean => DOCUMENT.test(name.trim());

/** Drawing a long document takes its time. */
const DELAY_MS = 90_000;
const lookSchema = z.union([
  z.object({
    ok: z.literal(true),
    image: z.string(),
    pages: z.number(),
    shown: z.string(),
    alerts: z.array(z.string()),
  }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

export interface PagesView {
  readonly bytes: Buffer;
  readonly pages: number;
  readonly shown: string;
  readonly alerts: readonly string[];
}

/** Pages of a document; an `ImageError` the model can act on when they cannot be shown. */
export async function documentPages(userId: number, path: string, pages: string): Promise<PagesView> {
  const query = new URLSearchParams({ path, pages });
  const answer = await fetchRelayedBytes(userId, `/api/sandbox/office/look?${query}`, {
    maxBytes: 2 * UPLOAD_MAX_BYTES,
    delaiMs: DELAY_MS,
  });
  const invalid = (message: string): ImageError => new ImageError(message, { code: "invalid" });
  const read =
    answer &&
    lookSchema.safeParse(
      bestEffort("office pages: answer of the host", () => JSON.parse(answer.toString()) as unknown),
    );
  if (!read?.success) throw invalid(`The pages of ${path} could not be drawn.`);
  if (!read.data.ok) throw invalid(`${path}: ${read.data.error}`);
  const { image, ...rest } = read.data;
  return { bytes: Buffer.from(image, "base64"), ...rest };
}
