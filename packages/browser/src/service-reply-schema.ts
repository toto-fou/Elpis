// SPDX-License-Identifier: MIT
/** packages/browser/src/service-reply-schema.ts — what the package reads of the replies of the browser service (MESSAGE). The envelope the service builds is strict (a reply that does not match is malformed, never repaired); what comes from the page (items, ancestors) is read item by item, an odd item is skipped with a trace. Every other field is only forwarded. */
import { z } from "zod";

import { warnIssues } from "./trace";

const anObject = z.record(z.string(), z.unknown());

/** A decoded reply: `fields` is how the code reads it, `raw` the reply that travels on (its values are the decoded ones, never copied). */
interface Reply<T> {
  readonly fields: T;
  readonly raw: Record<string, unknown>;
}

function readReply<S extends z.ZodType>(
  schema: S,
  decoded: unknown,
  label: string,
): Reply<z.output<S>> | null {
  const o = anObject.safeParse(decoded);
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

const serviceErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
  fix: z.string().optional(),
  tab_hint: z.string().optional(),
});
/** Body of a non-200 reply: `error` is always sent; `code`, `fix` and `tab_hint` only by the branches that have them. */
export const parseServiceError = (decoded: unknown): Reply<z.infer<typeof serviceErrorSchema>> | null =>
  readReply(serviceErrorSchema, decoded, "[browser] service error reply");

const pageStateSchema = z.object({ error: z.string().optional(), url: z.string().optional() });
/** Outcome of an action or of a light snapshot: an `error` text on failure, the page `url` on a success that has one. */
export const parsePageState = (decoded: unknown): Reply<z.infer<typeof pageStateSchema>> | null =>
  readReply(pageStateSchema, decoded, "[browser] page state reply");

const snapshotSchema = z.object({ url: z.string() });
/** Reply of `/smart_inspect` as the session URL lookup reads it: always carries the page `url`. */
export const parseSnapshot = (decoded: unknown): Reply<z.infer<typeof snapshotSchema>> | null =>
  readReply(snapshotSchema, decoded, "[browser] snapshot reply");

/** The capture fields of a success reply or of a tool result: file name (`null` when no image was asked), step number when step captures are on. */
export const captureShape = {
  screenshot: z.string().nullable().optional(),
  screenshot_step: z.int().positive().optional(),
};
const screenshotReplySchema = z.object({ ...captureShape, elements: z.array(z.unknown()).optional() });
/** Success reply of a screenshot (a failure carries `error` and is read with `parsePageState` first); `elements` (a list of annotated elements) is forwarded. */
export const parseScreenshotReply = (decoded: unknown): Reply<z.infer<typeof screenshotReplySchema>> | null =>
  readReply(screenshotReplySchema, decoded, "[browser] screenshot reply");

const inspectionSchema = z.object({ interactives: z.array(z.unknown()) });
const inspectedItemSchema = z.object({
  role: z.string(),
  type: z.string(),
  name: z.string(),
  text: z.string(),
});
type InspectedItem = z.infer<typeof inspectedItemSchema>;

/** The interactive elements of an inspection (role, type, name, text) and whether all of them were readable; `null` when the reply has no list of them. The items come from the page: an odd one is skipped and traced. */
export function parseInspection(decoded: unknown): { items: InspectedItem[]; complete: boolean } | null {
  const reply = readReply(inspectionSchema, decoded, "[browser] inspection reply");
  if (reply === null) return null;
  const items = readItems(inspectedItemSchema, reply.fields.interactives, "[browser] inspection item");
  return { items, complete: items.length === reply.fields.interactives.length };
}

const ancestorSchema = z.object({ tag: z.string(), role: z.string(), name: z.string() });
/** DOM ancestors of the element an action reached; they come from the page: an odd one is skipped and traced, and a value that is not a list has none. */
export function parseAncestors(decoded: unknown): z.infer<typeof ancestorSchema>[] {
  const list = z.array(z.unknown()).safeParse(decoded);
  if (!list.success) {
    warnIssues("[browser] ancestors of an action reply", list.error);
    return [];
  }
  return readItems(ancestorSchema, list.data, "[browser] ancestor");
}

/** The items that match `schema`; one that does not is skipped with a warning naming its fields (never its values). */
export function readItems<S extends z.ZodType>(
  schema: S,
  items: readonly unknown[],
  label: string,
): z.output<S>[] {
  const out: z.output<S>[] = [];
  for (const item of items) {
    const r = schema.safeParse(item);
    if (r.success) out.push(r.data);
    else warnIssues(label, r.error);
  }
  return out;
}
