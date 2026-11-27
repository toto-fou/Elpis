// SPDX-License-Identifier: MIT
/** packages/browser/src/service-reply-schema.ts — what the package reads of the replies of the browser service (MESSAGE): the service ships with the host, so a reply that does not match is malformed, never repaired; every other field is only forwarded. */
import { z } from "zod";

import { warnIssues } from "./trace";

/** The decoded reply itself (same object, never copied): what is forwarded to the model. */
const objet = z.custom<Record<string, unknown>>(
  (v) => typeof v === "object" && v !== null && !Array.isArray(v),
  "expected an object",
);

/** A decoded reply: `fields` is how the code reads it, `raw` the object that travels on. */
export interface Reply<T> {
  readonly fields: T;
  readonly raw: Record<string, unknown>;
}

function lireReponse<S extends z.ZodType>(
  schema: S,
  brut: unknown,
  label: string,
): Reply<z.output<S>> | null {
  const o = objet.safeParse(brut);
  if (!o.success) {
    warnIssues(label, o.error);
    return null;
  }
  const r = schema.safeParse(o.data);
  if (!r.success) {
    warnIssues(label, r.error);
    return null;
  }
  return { fields: r.data, raw: o.data };
}

/** Body of a non-200 reply: `error` is always sent; `code`, `fix` and `tab_hint` only by the branches that have them. */
export const serviceErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  fix: z.string().optional(),
  tab_hint: z.string().optional(),
});
export type ServiceError = z.infer<typeof serviceErrorSchema>;
export const parseServiceError = (brut: unknown): Reply<ServiceError> | null =>
  lireReponse(serviceErrorSchema, brut, "[browser] service error reply");

/** Outcome of an action or of a light snapshot: an `error` text on failure, the page `url` on a success that has one. */
export const pageStateSchema = z.object({ error: z.string().optional(), url: z.string().optional() });
export type PageState = z.infer<typeof pageStateSchema>;
export const parsePageState = (brut: unknown): Reply<PageState> | null =>
  lireReponse(pageStateSchema, brut, "[browser] page state reply");

/** Reply of `/smart_inspect` as the session URL lookup reads it: always carries the page `url`. */
export const snapshotSchema = z.object({ url: z.string() });
export const parseSnapshot = (brut: unknown): Reply<z.infer<typeof snapshotSchema>> | null =>
  lireReponse(snapshotSchema, brut, "[browser] snapshot reply");

/** Reply of a screenshot: file name (`null` when no image was asked), step number when step captures are on, annotated elements (a list, forwarded) with `annotate`. */
export const screenshotReplySchema = z.object({
  error: z.string().optional(),
  screenshot: z.string().nullable().optional(),
  screenshot_step: z.int().positive().optional(),
  elements: z.array(z.unknown()).optional(),
});
export type ScreenshotReply = z.infer<typeof screenshotReplySchema>;
export const parseScreenshotReply = (brut: unknown): Reply<ScreenshotReply> | null =>
  lireReponse(screenshotReplySchema, brut, "[browser] screenshot reply");

/** Reply of an inspection: the interactive elements, each with its role, type, name and text (empty when the page has none). */
export const inspectionSchema = z.object({
  interactives: z.array(z.object({ role: z.string(), type: z.string(), name: z.string(), text: z.string() })),
});
export type Inspection = z.infer<typeof inspectionSchema>;
export const parseInspection = (brut: unknown): Reply<Inspection> | null =>
  lireReponse(inspectionSchema, brut, "[browser] inspection reply");

/** DOM ancestors of the element an action reached (`ancestors` of an action reply). */
export const ancestorsSchema = z.array(z.object({ tag: z.string(), role: z.string(), name: z.string() }));
export type Ancestors = z.infer<typeof ancestorsSchema>;
export function parseAncestors(brut: unknown): Ancestors | null {
  const r = ancestorsSchema.safeParse(brut);
  if (r.success) return r.data;
  warnIssues("[browser] ancestors of an action reply", r.error);
  return null;
}
