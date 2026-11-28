// SPDX-License-Identifier: MIT
/** packages/mcp/src/stored-server-schema.ts — a personal MCP server as stored in the account settings (`mcp_servers`): one schema, read item by item. */
import { booleanFromText } from "@elpis/config";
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

/** The identifier of an entry as the stored reader knows it: non-empty text or a number as text; `null` for an entry with none (absent, empty or 0). */
export function entryKey(e: { readonly raw: Readonly<Record<string, unknown>> }): string | null {
  return objectKey(e.raw);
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

/** One item of the stored list, in its position: an entry that reads, or an object that does not (as stored). */
export type StoredItem =
  { readonly entry: StoredServer } | { readonly unreadable: Readonly<Record<string, unknown>> };

/** The stored list item by item, in order; what is not an object is left out. A document that is not a list gives no item (one warning). */
export function storedItems(raw: unknown): StoredItem[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    warnOnce("mcp_servers : ignored (not a list)");
    return [];
  }
  const out: StoredItem[] = [];
  raw.forEach((item, i) => {
    const e = readStoredServer(item, `mcp_servers/${i}`);
    if (e !== null) out.push({ entry: e });
    else if (typeof item === "object" && item !== null && !Array.isArray(item))
      out.push({ unreadable: { ...item } });
  });
  return out;
}

/** The stored list split in the entries that read and the objects that do not (as stored). */
export function splitStoredServers(raw: unknown): {
  entries: StoredServer[];
  unreadable: Record<string, unknown>[];
} {
  const items = storedItems(raw);
  return {
    entries: items.flatMap((i) => ("entry" in i ? [i.entry] : [])),
    unreadable: items.flatMap((i) => ("unreadable" in i ? [{ ...i.unreadable }] : [])),
  };
}

/** The stored list, item by item: an entry that cannot be read is skipped, the others stay. */
export function readStoredServers(raw: unknown): StoredServer[] {
  return splitStoredServers(raw).entries;
}

/** The identifier of a stored or received object as the stored reader knows it: non-empty text or a number as text; `null` otherwise. */
export function objectKey(o: Readonly<Record<string, unknown>>): string | null {
  const id = Object.hasOwn(o, "id") ? o["id"] : undefined;
  return (typeof id === "string" && id !== "") || (typeof id === "number" && Number.isFinite(id) && id !== 0)
    ? String(id)
    : null;
}

/** What the public view shows of an entry that does not read: its identifier, its name when it is text and its position among the entries that do not read (the way to name one that has no usable id); never its content. */
export function unreadablePlaceholder(
  o: Readonly<Record<string, unknown>>,
  position: number,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const id = Object.hasOwn(o, "id") ? o["id"] : undefined;
  if (typeof id === "string" || typeof id === "number") out["id"] = id;
  const name = Object.hasOwn(o, "name") ? o["name"] : undefined;
  if (typeof name === "string") out["name"] = name;
  out["unreadable"] = true;
  out["position"] = position;
  return out;
}

/** The `visible` flag of a stored entry as the view and the save read it: a boolean as it is, 0 and 1, a boolean word as `config.json` reads one; absent when the entry has none, shown (true) when it holds another form. */
export function visibleOf(o: Readonly<Record<string, unknown>>): boolean | undefined {
  if (!Object.hasOwn(o, "visible") || o["visible"] === null || o["visible"] === undefined) return undefined;
  const v = o["visible"];
  if (typeof v === "boolean") return v;
  if (v === 0 || v === 1) return v === 1;
  return (typeof v === "string" ? booleanFromText(v) : undefined) ?? true;
}

/** Why a received entry cannot be stored (null when it can): the fields the stored reader reads must have the forms it accepts, so that a save never writes what the reader refuses. */
export function receivedEntryProblem(raw: Readonly<Record<string, unknown>>): string | null {
  const id = Object.hasOwn(raw, "id") ? raw["id"] : undefined;
  if (id !== undefined && id !== null && id !== "" && !storedServerSchema.shape.id.safeParse(id).success)
    return "id";
  const visible = Object.hasOwn(raw, "visible") ? raw["visible"] : undefined;
  if (visible !== undefined && visible !== null && typeof visible !== "boolean") return "visible";
  return null;
}
