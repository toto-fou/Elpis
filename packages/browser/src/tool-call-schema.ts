// SPDX-License-Identifier: MIT
/** packages/browser/src/tool-call-schema.ts — what the session tracker reads of a `pw_*` tool call (arguments the model wrote) and of its result (text the tool returned): verb, session id, ownership and capture fields. */
import { z } from "zod";

import { warnIssues, warnNameOnly } from "./trace";

const verbSchemas = new Map<string, z.ZodObject<Record<string, z.ZodOptional<z.ZodNullable<z.ZodString>>>>>();

/** First non-blank verb among `keys` (`action`, then its synonyms; a field the model leaves null counts as absent); a call whose verb field is neither text nor null has no verb. */
export function parseVerb(keys: readonly string[], args: unknown): string {
  const cle = keys.join(",");
  let schema = verbSchemas.get(cle);
  if (schema === undefined) {
    schema = z.object(Object.fromEntries(keys.map((k) => [k, z.string().nullish()])));
    verbSchemas.set(cle, schema);
  }
  const r = schema.safeParse(args);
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

const sessionArgsSchema = z.object({ session_id: z.string().nullish(), sid: z.string().nullish() });
export type SessionArgs = z.infer<typeof sessionArgsSchema>;

/** The session fields of a call (`session_id`, and `sid` which some callers write instead); `null` when either is not text or null (a malformed `session_id` never falls back to `sid`). */
export function parseSessionArgs(args: unknown): SessionArgs | null {
  const r = sessionArgsSchema.safeParse(args);
  if (r.success) return r.data;
  warnIssues("[browser] tool arguments (session id)", r.error);
  return null;
}

/** The session a call names for a capture: `session_id`, else `sid` when `session_id` is absent, null or empty. */
export const sessionOfCall = (a: SessionArgs): string | null => a.session_id || a.sid || null;

/** Fields of a `pw_*` result that the tracker reads: the session of `start`, the outcome of `stop`, the captures. */
export const pwToolResultSchema = z.object({
  session_id: z.string().optional(),
  ok: z.boolean().optional(),
  error: z.string().optional(),
  screenshot: z.string().nullable().optional(),
  screenshot_step: z.int().positive().optional(),
  vision_screenshot: z.string().optional(),
});
export type PwToolResult = z.infer<typeof pwToolResultSchema>;

/** Decodes the text a `pw_*` tool returned (only its own fields are read: the text itself is what the model sees); `null` (and a warning that omits the content) when it is not JSON or does not match. */
export function parsePwToolResult(texte: string, label: string): PwToolResult | null {
  let brut: unknown;
  try {
    brut = JSON.parse(texte);
  } catch (e) {
    warnNameOnly(`[browser] ${label} is not JSON`, e);
    return null;
  }
  const r = pwToolResultSchema.safeParse(brut);
  if (r.success) return r.data;
  warnIssues(`[browser] ${label}`, r.error);
  return null;
}

const chatMessageSchema = z.object({
  content: z.union([z.string(), z.array(z.unknown()), z.null()]).optional(),
});

/** The text of a chat message (`null` when it carries parts or nothing); `undefined` when the value is not a message. */
export function parseChatMessageText(m: unknown): string | null | undefined {
  const r = chatMessageSchema.safeParse(m);
  if (r.success) return typeof r.data.content === "string" ? r.data.content : null;
  warnIssues("[browser] chat message", r.error);
  return undefined;
}
