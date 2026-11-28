// SPDX-License-Identifier: MIT
/** packages/mcp/src/stored-server-schema.ts — a personal MCP server as stored in the account settings (`mcp_servers`): one schema, read item by item. */
import { z } from "zod";

import { withoutNulls } from "./manifest-schema";
import { journalDe } from "./ports";

const text = z.string();

/** A vault reference: a positive whole number written as a number or as its digits (PostgreSQL hands it back as text); `null` for anything else. */
export function idSecretServeur(v: unknown): number | null {
  const n =
    typeof v === "number"
      ? v
      : typeof v === "bigint"
        ? Number(v)
        : typeof v === "string" && /^[1-9]\d{0,15}$/u.test(v)
          ? Number(v)
          : Number.NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Fields written before the vault: only the legacy readers (`secretsHerites`, `repriseHeritee`) open them, so their forms stay open here. */
const legacy = z.unknown().optional();

/** Only what a reader needs is named: the settings PUT copies `id` as sent (text or number) and writes the rest as text. */
export const storedServerSchema = z.object({
  id: z.union([text, z.number()]).optional(),
  name: text.optional(),
  type: text.optional(),
  url: text.optional(),
  command: text.optional(),
  auth_mode: text.optional(),
  auth_user: text.optional(),
  secret_id: z
    .unknown()
    .refine((v) => idSecretServeur(v) !== null, { error: "expected a positive whole number" })
    .optional(),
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
/** A stored entry that reads, with the object as stored (`raw`: what the public view and the write-back return, key order and unknown keys as stored, and what the pre-vault readers open). */
export type StoredServer = z.output<typeof storedServerSchema> & {
  readonly raw: Readonly<Record<string, unknown>>;
};

/** The identifier an entry is known by: its text or its number as text; `null` for an entry with no id (absent, empty or 0). */
export function entryKey(e: Pick<StoredServer, "id">): string | null {
  return e.id === undefined || e.id === "" || e.id === 0 ? null : String(e.id);
}

const log = (): ReturnType<typeof journalDe> => journalDe("mcp");

const THROTTLE_MS = 3_600_000;
const warnedAt = new Map<string, number>();

/** One warning per distinct message and hour: an unreadable entry is met again on every turn. */
export function warnOnce(message: string): void {
  const now = Date.now();
  const seen = warnedAt.get(message);
  if (seen !== undefined && now - seen < THROTTLE_MS) return;
  if (warnedAt.size >= 200) warnedAt.clear();
  warnedAt.set(message, now);
  log().warn(message);
}

/** Tests: forget what was already warned. */
export function forgetStoredServerWarnings(): void {
  warnedAt.clear();
}

/** One stored entry, or `null` (with a warning naming the key, never the value) when it cannot be read: a server is never connected from half of its entry. */
export function readStoredServer(raw: unknown, where = "mcp_servers"): StoredServer | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    warnOnce(`${where} : entry skipped (not an object)`);
    return null;
  }
  const parsed = storedServerSchema.safeParse(withoutNulls(raw));
  if (parsed.success) return { ...parsed.data, raw: { ...raw } };
  warnOnce(
    `${where} : entry skipped — ${parsed.error.issues.map((i) => `${i.path.join("/")} : ${i.message}`).join("; ")}`,
  );
  return null;
}

/** The stored list, item by item: an entry that cannot be read is skipped, the others stay; the objects that did not read are returned as stored, for the writers to put back. */
export function splitStoredServers(raw: unknown): {
  entries: StoredServer[];
  unreadable: Record<string, unknown>[];
} {
  const entries: StoredServer[] = [];
  const unreadable: Record<string, unknown>[] = [];
  if (raw === undefined || raw === null) return { entries, unreadable };
  if (!Array.isArray(raw)) {
    warnOnce("mcp_servers : ignored (not a list)");
    return { entries, unreadable };
  }
  raw.forEach((item, i) => {
    const e = readStoredServer(item, `mcp_servers/${i}`);
    if (e !== null) entries.push(e);
    else if (typeof item === "object" && item !== null && !Array.isArray(item)) unreadable.push({ ...item });
  });
  return { entries, unreadable };
}

/** The stored list, item by item: an entry that cannot be read is skipped, the others stay. */
export function readStoredServers(raw: unknown): StoredServer[] {
  return splitStoredServers(raw).entries;
}
