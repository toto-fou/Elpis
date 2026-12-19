// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/images.ts — the account's images: engine status, gallery of originals, versions, upload, creation and AI edit streams, keep, deletion; an image file (`GET /api/images/:id`) is not JSON. */
import { z } from "zod";

import { entier, horodatage } from "./commun";

const imagePreferencesSchema = z.object({
  ratio: z.string(),
  side: entier,
  n: entier,
  enhance: z.boolean(),
});
/** Engine absent, disabled or closed to the account: only `ready` and `available` false; otherwise the full status. */
export const imageStatusResponseSchema = z.union([
  z.object({ ready: z.literal(false), available: z.literal(false) }),
  z.object({
    ready: z.literal(true),
    available: z.boolean(),
    tool_enabled: z.boolean(),
    provider: z.string(),
    model: z.string(),
    ratios: z.array(z.string()),
    sides: z.array(entier),
    default_side: entier,
    max_side: entier,
    step: entier,
    max_n: entier,
    size_policy: z.string(),
    sizes: z.array(z.unknown()),
    /** `edit`: the engine edits an image from an instruction; `mask`: it repaints only a painted zone. */
    features: z.object({
      seed: z.boolean(),
      negative: z.boolean(),
      steps: z.boolean(),
      strength: z.boolean(),
      edit: z.boolean(),
      mask: z.boolean(),
    }),
    enhance_enabled: z.boolean(),
    /** The video engine; `null` without one. `start_image`: it animates an image. */
    video: z
      .object({
        ratios: z.array(z.string()),
        sides: z.array(entier),
        default_side: entier,
        max_side: entier,
        step: entier,
        max_seconds: entier,
        start_image: z.boolean(),
      })
      .nullable(),
    keep_per_user: entier,
    prefs: imagePreferencesSchema,
    stored: entier,
  }),
]);
export type ImageStatusResponse = z.infer<typeof imageStatusResponseSchema>;

/** Where an image comes from: the engine, a saved edit of another image, or an upload from the user's computer. */
export const imageSourceSchema = z.enum(["generated", "edited", "imported"]);
export type ImageSource = z.infer<typeof imageSourceSchema>;

export const storedImageSchema = z.object({
  id: z.string(),
  url: z.string(),
  thumb_url: z.string(),
  width: entier,
  height: entier,
  mime: z.string(),
  /** Playing time of a video; absent for an image. */
  seconds: z.number().optional(),
  /** The image a video starts from. */
  start_image: z.string().optional(),
  seed: entier.optional(),
  chat_id: z.string().nullable(),
  prompt: z.string(),
  model: z.string(),
  created_at: horodatage,
  revised_prompt: z.string().optional(),
  source: imageSourceSchema,
  /** Original this image is a version of; `null` for an original. */
  parent_id: z.string().nullable(),
  /** Saved versions of an original (0 for a version itself). */
  versions: entier,
});
export type StoredImage = z.infer<typeof storedImageSchema>;

/** Originals only, newest first; `next_before`: cursor of the next page, `null` at the end. */
export const galleryResponseSchema = z.object({
  items: z.array(storedImageSchema),
  next_before: horodatage.nullable(),
  total: entier,
  keep: entier,
});
export type GalleryResponse = z.infer<typeof galleryResponseSchema>;

/** An original and its saved versions, oldest version first. */
export const imageVersionsResponseSchema = z.object({
  original: storedImageSchema,
  versions: z.array(storedImageSchema),
});
export type ImageVersionsResponse = z.infer<typeof imageVersionsResponseSchema>;

/** `POST /api/images`: a PNG, JPEG or WebP data URL; with `parent_id` it is saved as a version of that image, otherwise as an import. */
export const imageUploadBodySchema = z.object({
  image: z.string().min(1),
  parent_id: z.string().min(1).optional(),
  prompt: z.string().max(4000).optional(),
});

/** The model picked in the chat: its id, and the connector's as the selector holds it (digits; empty, 0 or null for the built-in engine). */
const pickedModelSchema = z.object({
  model: z.string().nullable(),
  connector_id: z.union([z.string().regex(/^[0-9]*$/), entier.min(0), z.null()]),
});

/** `POST /api/images/:image_id/edit`: an instruction, an optional zone mask (PNG data URL, white = repaint), the number of variants, and the main model that rewrites the instruction first (absent: sent as typed). */
export const imageEditBodySchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  mask: z.string().min(1).optional(),
  n: entier.min(1).max(8).default(1),
  enhance: pickedModelSchema.optional(),
});

/** `POST /api/images/generate`: a description, the size, the number of images, the engine's options, and the main model that rewrites the description first (absent: sent as typed). */
export const imageGenerateBodySchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  size: z.string().regex(/^[0-9]{1,5}x[0-9]{1,5}$/),
  n: entier.min(1).max(8).default(1),
  seed: entier.min(0).optional(),
  steps: entier.min(1).max(200).optional(),
  negative_prompt: z.string().max(2000).optional(),
  enhance: pickedModelSchema.optional(),
});

/** `POST /api/images/video`: a description (the movement, when it starts from an image of the account), the size, the playing time, the engine's options, and the main model that rewrites the text first (absent: sent as typed). */
export const videoGenerateBodySchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  size: z.string().regex(/^[0-9]{1,5}x[0-9]{1,5}$/),
  seconds: entier.min(1).max(30),
  start_image: z.string().min(1).optional(),
  seed: entier.min(0).optional(),
  steps: entier.min(1).max(200).optional(),
  negative_prompt: z.string().max(2000).optional(),
  enhance: pickedModelSchema.optional(),
});

/** One NDJSON line of a creation or an AI edit, `progress` being `enhancing` while the main model writes; `done` carries the images (an edit's are pending until kept), their `revised_prompt` absent when the text was sent as typed. */
export const imageJobEventSchema = z.discriminatedUnion("event", [
  z.object({ event: z.literal("queued"), position: entier.nullable() }),
  z.object({ event: z.literal("progress"), status: z.string(), pct: z.number().nullable() }),
  z.object({ event: z.literal("done"), images: z.array(storedImageSchema) }),
  z.object({ event: z.literal("error"), message: z.string() }),
]);
export type ImageJobEvent = z.infer<typeof imageJobEventSchema>;

/** `/api/images/video`: the account's video, which is made without the page, one at a time; `null` without one. Its last event stays until the next one starts, the server restarts or it is stopped. */
export const videoJobResponseSchema = z.object({
  job: z.object({ prompt: z.string(), elapsed_s: entier, state: imageJobEventSchema }).nullable(),
});
export type VideoJobResponse = z.infer<typeof videoJobResponseSchema>;
