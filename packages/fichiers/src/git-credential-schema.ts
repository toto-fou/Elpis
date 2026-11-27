// SPDX-License-Identifier: MIT
/** packages/fichiers/src/git-credential-schema.ts — the credential the core returns for a repository (`GET /api/internal/git/credential`): text fields the core always builds; anything else is refused, never read as text. */
import { z } from "zod";

import { journalDe, warnThrottled } from "@elpis/common";

const gitCredentialSchema = z.object({
  /** Never empty: the core returns no credential without a token. */
  token: z.string().min(1),
  host: z.string(),
  username: z.string().nullish(),
});
export type GitCredential = z.infer<typeof gitCredentialSchema>;

/** The credential of a reply, or `null` (one throttled warning with the key paths, never a value) when the reply does not fit. */
export function parseGitCredential(raw: unknown): GitCredential | null {
  const r = gitCredentialSchema.safeParse(raw);
  if (r.success) return r.data;
  warnThrottled(
    "[git] connector credential refused",
    new Error(r.error.issues.map((i) => i.path.join(".") || "(reply)").join(",")),
    journalDe("git"),
  );
  return null;
}
