// SPDX-License-Identifier: MIT
/** apps/core/src/git/legacy-credentials-schema.ts — the old `/work/.git-credentials.json` of the sandbox (RELAYED: the agent can write it). One entry per provider key; `token`, `url` and `user` are text, `null` or absent, anything else makes the whole import refuse (the file is then kept), as an entry of another type cannot be told from a bad write. */
import { z } from "zod";

import { warnThrottled } from "@elpis/common";

const TEXT = z
  .string()
  .nullish()
  .transform((v) => v ?? "");

/** `token` and `url` are trimmed; `user` is kept as written. */
const legacyEntrySchema = z.object({
  token: TEXT.transform((v) => v.trim()),
  url: TEXT.transform((v) => v.trim()),
  user: TEXT,
});
export type LegacyEntry = z.infer<typeof legacyEntrySchema>;

const legacyFileSchema = z.record(z.string(), z.unknown());

/** The entries of the file by provider key, `null` when it is not a JSON object. */
export function parseLegacyFile(raw: unknown): Record<string, unknown> | null {
  const r = legacyFileSchema.safeParse(raw);
  return r.success ? r.data : null;
}

/** The entry of a provider key, `null` for an entry that is not an object (skipped, traced once); throws when a field has another type than text. */
export function parseLegacyEntry(raw: unknown): LegacyEntry | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    warnThrottled("[git] legacy credentials entry skipped", new Error("not an object"));
    return null;
  }
  const r = legacyEntrySchema.safeParse(raw);
  if (r.success) return r.data;
  throw new TypeError(
    `unreadable field in .git-credentials.json: ${r.error.issues.map((i) => i.path.join(".")).join(",")}`,
  );
}
