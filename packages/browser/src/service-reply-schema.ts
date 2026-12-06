// SPDX-License-Identifier: MIT
/** packages/browser/src/service-reply-schema.ts — what the package reads of the replies of the browser service (MESSAGE). The envelope the service builds is strict (a reply that does not match is malformed, never repaired); what comes from the page (items, ancestors) is read item by item, an odd item is skipped with a trace. Every other field is only forwarded. */
import { readEach, readOne } from "@elpis/common";
import { z } from "zod";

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
  const raw = readOne(anObject, decoded, label);
  const fields = raw === null ? null : readOne(schema, raw, label);
  return raw === null || fields === null ? null : { fields, raw };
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
  const items = readEach(inspectedItemSchema, reply.fields.interactives, "[browser] inspection item");
  return { items, complete: items.length === reply.fields.interactives.length };
}

const ancestorSchema = z.object({ tag: z.string(), role: z.string(), name: z.string() });
/** DOM ancestors of the element an action reached; they come from the page: an odd one is skipped and traced, and a value that is not a list has none. */
export function parseAncestors(decoded: unknown): z.infer<typeof ancestorSchema>[] {
  const list = readOne(z.array(z.unknown()), decoded, "[browser] ancestors of an action reply");
  return list === null ? [] : readEach(ancestorSchema, list, "[browser] ancestor");
}

const startReplySchema = z.object({
  session_id: z.string().optional(),
  sid: z.string().optional(),
  ok: z.boolean().optional(),
  error: z.string().optional(),
});
/** Reply of `/start` as the tool host receives it: the service's success (`session_id`; `sid` from older services) or the client's error envelope (`ok: false`, `error`, and the `session_id` of a 409 that names the open session). */
export const parseStartReply = (decoded: unknown): Reply<z.infer<typeof startReplySchema>> | null =>
  readReply(startReplySchema, decoded, "[browser] start reply");

const sessionsReplySchema = z.object({ sessions: z.array(z.unknown()) });
const sessionItemSchema = z.object({
  session_id: z.string(),
  url: z.string(),
  origin: z.string().optional(),
  tabs: z.int(),
  active_tab: z.int(),
});

/** The sessions of a `/sessions` reply, each read on its own beside the item as sent (`raw`: what a filtered list forwards), and whether all of them were readable; `null` when the reply has no list. An odd item is skipped and traced. */
export function parseSessionsList(
  decoded: unknown,
): { sessions: Reply<z.infer<typeof sessionItemSchema>>[]; complete: boolean } | null {
  const reply = readReply(sessionsReplySchema, decoded, "[browser] sessions reply");
  if (reply === null) return null;
  const sessions = reply.fields.sessions.flatMap((item) => {
    const session = readReply(sessionItemSchema, item, "[browser] session item");
    return session === null ? [] : [session];
  });
  return { sessions, complete: sessions.length === reply.fields.sessions.length };
}
