// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/studio/editor/api.ts — the editor's server calls: image bytes, saved version, AI edit stream (NDJSON), kept variant, discarded variants. */
import { imageEditEventSchema, storedImageSchema } from "@elpis/contracts";
import type {
  ImageEditEvent,
  StoredImage,
  imageEditBodySchema,
  imageUploadBodySchema,
} from "@elpis/contracts";
import type { z } from "zod";

import type { HttpClient } from "../../../platform/http/client";
import { failureMessage } from "../../../platform/http/result";
import type { ApiResult } from "../../../platform/http/result";
import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { readNdjson } from "../../../platform/streams/ndjson";
import { createImagesApi } from "../../images/api";

export type EditBody = z.input<typeof imageEditBodySchema>;
export type EditProgress = Extract<ImageEditEvent, { event: "queued" | "progress" }>;

/** How an AI edit ended: variants to choose from, a message to show, a stop asked by the user, or nothing to say (session ended). */
type EditOutcome =
  | { readonly type: "done"; readonly variants: readonly StoredImage[] }
  | { readonly type: "failed"; readonly message: string }
  | { readonly type: "stopped" }
  | { readonly type: "silent" };

class UnreadableLineError extends Error {}

const imagePath = (id: string): string => `/api/images/${encodeURIComponent(id)}`;

function failed(message: string): EditOutcome {
  return { type: "failed", message };
}

/** Runs an AI edit of `imageId`; every line is checked against the contract, and an unreadable one ends the run as an error. */
export async function streamImageEdit(
  http: HttpClient,
  imageId: string,
  body: EditBody,
  signal: AbortSignal,
  onProgress: (event: EditProgress) => void,
): Promise<EditOutcome> {
  const r = await http.response(`${imagePath(imageId)}/edit`, { method: "POST", signal }, { json: body });
  if (r.type === "aborted") return { type: "stopped" };
  if (r.type !== "ok") {
    const message = failureMessage(r, t("studio:editor.ai.failed"), { detail: true });
    return message === null ? { type: "silent" } : failed(message);
  }
  const stream = r.value.body;
  if (!stream) return failed(t("studio:editor.ai.incomplete_reply"));
  try {
    const lines = readNdjson(stream, {
      onInvalidLine: (line) => {
        throw new UnreadableLineError(line.slice(0, 200));
      },
    });
    for await (const raw of lines) {
      const parsed = imageEditEventSchema.safeParse(raw);
      if (!parsed.success) {
        log.warn("[studio] AI edit event off contract:", parsed.error.message);
        return failed(t("studio:editor.ai.unreadable_reply"));
      }
      const event = parsed.data;
      if (event.event === "done") return { type: "done", variants: event.variants };
      if (event.event === "error") return failed(event.message);
      onProgress(event);
    }
  } catch (e) {
    if (signal.aborted) return { type: "stopped" };
    if (e instanceof UnreadableLineError) {
      log.warn("[studio] unreadable AI edit line:", e.message);
      return failed(t("studio:editor.ai.unreadable_reply"));
    }
    log.warn("[studio] AI edit stream interrupted:", e);
    return failed(t("common:errors.network"));
  }
  return failed(t("studio:editor.ai.incomplete_reply"));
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
  return http.request("/api/images", { method: "POST" }, { json: body, schema: storedImageSchema });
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
