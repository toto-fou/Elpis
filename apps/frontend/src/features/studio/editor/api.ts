// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/api.ts — the editor's server calls: image bytes, saved version, AI edit stream (NDJSON), kept variant, discarded variants. */
import { storedImageSchema } from "@elpis/contracts";
import type { StoredImage, imageEditBodySchema, imageUploadBodySchema } from "@elpis/contracts";
import type { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import type { ApiResult } from "../../../platform/http/result";
import { log } from "../../../platform/log";
import { createImagesApi } from "../../images/api";
import { runImageJob } from "../job";
import type { JobOutcome, JobPhase } from "../job";

export type EditBody = z.input<typeof imageEditBodySchema>;

const imagePath = (id: string): string => `/api/images/${encodeURIComponent(id)}`;

/** Runs an AI edit of `imageId` and follows it to its variants. */
export function streamImageEdit(
  http: HttpClient,
  imageId: string,
  body: EditBody,
  signal: AbortSignal,
  onPhase: (phase: JobPhase) => void,
): Promise<JobOutcome> {
  return runImageJob(http, `${imagePath(imageId)}/edit`, body, signal, onPhase);
}

export function fetchImageBytes(http: HttpClient, image: StoredImage): Promise<ApiResult<Blob>> {
  return http.bytes(image.url);
}

/** Saves a PNG data URL as a new version of `parent`; the original stays untouched. */
export function saveVersion(
  http: HttpClient,
  parent: StoredImage,
  png: string,
): Promise<ApiResult<StoredImage>> {
  const body: z.input<typeof imageUploadBodySchema> = { image: png, parent_id: parent.id };
  if (parent.prompt) body.prompt = parent.prompt;
  return createImagesApi(http).upload(body);
}

export function keepVariant(http: HttpClient, variant: StoredImage): Promise<ApiResult<StoredImage>> {
  return http.request(`${imagePath(variant.id)}/keep`, { method: "POST" }, { schema: storedImageSchema });
}

/** Deletes variants the user did not keep; a failure is logged, the server purges pending variants on its own. */
export async function discardVariants(http: HttpClient, variants: readonly StoredImage[]): Promise<void> {
  const images = createImagesApi(http);
  const results = await Promise.all(variants.map(async (v) => [v.id, await images.delete(v.id)] as const));
  for (const [id, result] of results)
    if (result === "echec") log.warn("[studio] AI variant not deleted, left to the server's purge:", id);
}
