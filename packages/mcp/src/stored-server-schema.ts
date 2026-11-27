// SPDX-License-Identifier: MIT
/** packages/mcp/src/stored-server-schema.ts — a personal MCP server as stored in the account settings (`mcp_servers`): one schema, read item by item. */
import { z } from "zod";

import { journalDe } from "./ports";

const text = z.string();

/** The vault reference: a positive whole number, or its digits as text (PostgreSQL hands it back as text). */
const secretRef = z.union([z.int().positive(), z.string().regex(/^[1-9]\d{0,15}$/)]);

/** Fields written before the vault: only the legacy readers (`secretsHerites`, `repriseHeritee`) open them, so their forms stay open here. */
const legacy = z.unknown().optional();

export const storedServerSchema = z.object({
  id: z.union([text, z.int()]).optional(),
  name: text.optional(),
  type: text.optional(),
  url: text.optional(),
  command: text.optional(),
  visible: z.boolean().optional(),
  auth_mode: text.optional(),
  auth_user: text.optional(),
  secret_id: secretRef.optional(),
  secret_error: text.optional(),
  auth_enc: legacy,
  key_scheme: legacy,
  headers_enc: legacy,
  env_enc: legacy,
  extra_scheme: legacy,
  authorization: legacy,
  basic_auth: legacy,
  auth_secret: legacy,
  headers: legacy,
  env: legacy,
});
export type StoredServer = z.output<typeof storedServerSchema>;

const log = (): ReturnType<typeof journalDe> => journalDe("mcp");

/** A key that is `null` reads as unset. */
function withoutNulls(raw: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== null));
}

/** One stored entry, or `null` (with a warning naming the key, never the value) when it cannot be read: a server is never connected from half of its entry. */
export function readStoredServer(raw: unknown, where = "mcp_servers"): StoredServer | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    log().warn(`${where} : entry skipped (not an object)`);
    return null;
  }
  const parsed = storedServerSchema.safeParse(withoutNulls(raw as Record<string, unknown>));
  if (parsed.success) return parsed.data;
  log().warn(
    `${where} : entry skipped — ${parsed.error.issues.map((i) => `${i.path.join("/")} : ${i.message}`).join("; ")}`,
  );
  return null;
}

/** The stored list, item by item: an entry that cannot be read is skipped, the others stay. */
export function readStoredServers(raw: unknown): StoredServer[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    log().warn("mcp_servers : ignored (not a list)");
    return [];
  }
  const out: StoredServer[] = [];
  raw.forEach((item, i) => {
    const e = readStoredServer(item, `mcp_servers/${i}`);
    if (e !== null) out.push(e);
  });
  return out;
}
