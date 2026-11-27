// SPDX-License-Identifier: MIT
/** packages/browser/src/tool-call-schema.ts — what the session tracker reads of a `pw_*` tool call (arguments the model wrote) and of its result (text the tool returned): verb, session id, ownership and capture fields. Only own properties are read. */
import { z } from "zod";

import { captureShape } from "./service-reply-schema";
import { warnIssues, warnNameOnly } from "./trace";

/** The value itself when it is a plain object (own properties only), `undefined` otherwise: Zod reads inherited properties too, the callers of this file never did. */
function plain(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null ? value : undefined;
}

/** First non-blank verb among `keys` (`action`, then its synonyms; a field the model leaves null counts as absent); a call whose verb field is neither text nor null has no verb. */
export function parseVerb(keys: readonly string[], args: unknown): string {
  const schema = z.object(Object.fromEntries(keys.map((k) => [k, z.string().nullish()])));
  const r = schema.safeParse(plain(args));
  if (!r.success) {
    warnIssues("[browser] tool arguments (verb)", r.error);
    return "";
  }
  for (const k of keys) {
    const v = r.data[k]?.trim();
    if (v) return v;
  }
  return "";
}

const sessionArgsSchema = z.object({ session_id: z.string().nullish() });

/** The session a call names (`session_id`); `null` when it names none or the field is not text. */
export function parseSessionId(args: unknown): string | null {
  const r = sessionArgsSchema.safeParse(plain(args));
  if (r.success) return r.data.session_id || null;
  warnIssues("[browser] tool arguments (session id)", r.error);
  return null;
}

/** On a coded action failure the service sends the paths of its capture instead of a file name. */
const failureCaptureSchema = z.object({
  screenshot_path: z.string().optional(),
  screenshot_file: z.string().optional(),
});

const toolResultSchema = z.object({
  session_id: z.string().optional(),
  ok: z.boolean().optional(),
  error: z.string().optional(),
  screenshot: z.union([z.string(), z.null(), failureCaptureSchema]).optional(),
  screenshot_step: captureShape.screenshot_step,
  vision_screenshot: z.string().optional(),
});
export type PwToolResult = z.infer<typeof toolResultSchema>;

/** Decodes the text a `pw_*` tool returned (only its own fields are read: the text itself is what the model sees); `null` (and a warning that omits the content) when it is not JSON or does not match. */
export function parsePwToolResult(text: string, label: string): PwToolResult | null {
  let decoded: unknown;
  try {
    decoded = JSON.parse(text);
  } catch (e) {
    warnNameOnly(`[browser] ${label} is not JSON`, e);
    return null;
  }
  const r = toolResultSchema.safeParse(decoded);
  if (r.success) return r.data;
  warnIssues(`[browser] ${label}`, r.error);
  return null;
}

const chatMessageSchema = z.object({ content: z.unknown().optional() });

/** The text of a chat message (`null` when its content is not text: parts, nothing); `undefined` when the value is not a message. */
export function parseChatMessageText(message: unknown): string | null | undefined {
  const r = chatMessageSchema.safeParse(plain(message));
  if (!r.success) {
    warnIssues("[browser] chat message", r.error);
    return undefined;
  }
  return typeof r.data.content === "string" ? r.data.content : null;
}
