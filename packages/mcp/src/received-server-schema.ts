// SPDX-License-Identifier: MIT
/** packages/mcp/src/received-server-schema.ts — a personal MCP server as a client sends it in the settings (`mcp_servers`): the forms of each field the merge reads. */
import { z } from "zod";

/** Text, or `null` read as the empty text (no name, no new secret). */
const text = z.string().nullish();

/** A pair as the settings page sends it (the view's `has_value` rides along, unread). */
const pair = z.object({ name: text, value: text });

/** What a client sends: `id` as text or a number (a stored id written as a number comes back as one), `visible` as a boolean, the other fields as text, pairs as a list; `null` reads as absent or empty. */
const receivedServerSchema = z.object({
  id: z.union([z.string(), z.number()]).nullish(),
  visible: z.boolean().nullish(),
  name: text,
  type: text,
  url: text,
  command: text,
  auth_mode: text,
  auth_user: text,
  auth_secret: text,
  headers: z.array(pair).nullish(),
  env: z.array(pair).nullish(),
});

/** Why a received entry cannot be stored (null when it can): the first field whose form no client sends, so that a save never stores a coerced value nor the reader refuses what was written. */
export function receivedEntryProblem(raw: Readonly<Record<string, unknown>>): string | null {
  const parsed = receivedServerSchema.safeParse(raw);
  if (parsed.success) return null;
  const field = parsed.error.issues[0]?.path[0];
  return typeof field === "string" ? field : "?";
}
