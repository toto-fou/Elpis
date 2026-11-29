// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/git-credential-schema.ts — the credential the core returns for a repository (`GET /api/internal/git/credential`): text fields the core always builds; anything else is refused, never read as text. */
import { z } from "zod";

import { journalDe, readOne } from "@elpis/common";

const gitCredentialSchema = z.object({
  /** Never empty: the core returns no credential without a token. */
  token: z.string().min(1),
  host: z.string(),
  username: z.string().nullish(),
});
export type GitCredential = z.infer<typeof gitCredentialSchema>;

/** The credential of a reply, or `null` (one throttled warning with the key paths, never a value) when the reply does not fit. */
export function parseGitCredential(raw: unknown): GitCredential | null {
  return readOne(gitCredentialSchema, raw, "[git] connector credential refused", journalDe("git"));
}
