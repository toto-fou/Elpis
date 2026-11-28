// SPDX-License-Identifier: MIT
/** apps/core/src/relay/internal-requests-schema.ts — the bodies the tool host sends to the internal relay routes (`/api/internal/*`): strict JSON types, the fields its senders always write required. */
import { z } from "zod";

/** Only kind of notification a host may create (end of a desktop automation run). */
const AUTOMATION = "automation";

/** `POST /api/internal/tokens/introspect`: the tool token to resolve. */
export const introspectRequestSchema = z.object({ token: z.string() });

/** `POST /api/internal/notifications`: an automation summary for the signed account. */
export const notificationRequestSchema = z.object({
  title: z.string().min(1).max(500),
  body: z.string().max(4000).default(""),
  kind: z.literal(AUTOMATION).default(AUTOMATION),
  ref_type: z.literal(AUTOMATION).default(AUTOMATION),
});

/** `POST /api/internal/git/pr`: the pull request a Git tool asks the core to open. */
export const pullRequestRequestSchema = z.object({
  remote_url: z.string().min(1).max(8192),
  head: z.string().min(1).max(1024),
  base: z.string().min(1).max(1024),
  title: z.string().min(1).max(256),
  body: z.string().max(200_000).default(""),
  draft: z.boolean().default(true),
});

/** `POST /api/internal/desktop/anchor`: an element pinned for a desktop query; `center` is relayed to the anchor store as received. */
export const anchorRequestSchema = z.object({
  target: z.string().max(200),
  query: z.string().min(1).max(2000),
  auto_id: z.string().min(1).max(512),
  role: z.string().max(100).default(""),
  center: z.array(z.unknown()).max(4).nullable().default(null),
});

/** `POST /api/internal/git/credential`: a credential typed by a person at an editor clone (`origine` is set by the host). */
export const typedCredentialRequestSchema = z.object({
  origine: z.string(),
  target: z.string(),
  username: z.string(),
  token: z.string(),
  provider_type: z.string(),
  scope: z.string().optional(),
});

/** `POST /api/internal/git/legacy-credentials`: an old `.git-credentials.json` file of the sandbox, in base64. */
export const legacyCredentialsRequestSchema = z.object({ data_b64: z.string() });
