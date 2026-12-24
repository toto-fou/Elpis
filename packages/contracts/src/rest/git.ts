// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/git.ts — git accounts of the account (`/api/git/connectors*`): scope on a host (the whole host, an organization or a repo), write-only token, server-side test and repo listing. */
import { z } from "zod";

import { dictionnaire, entier, horodatage } from "./commun";

export const gitConnectorSchema = z.object({
  id: entier,
  owner_user_id: entier,
  provider_type: z.string(),
  host: z.string(),
  /** `""`: the whole host; path of an organization or a repo; `null`: no scope (inactive account). */
  path: z.string().nullable(),
  api_base: z.string(),
  label: z.string(),
  username: z.string(),
  token_scheme: z.string(),
  created_at: horodatage,
  updated_at: horodatage,
  last_used: horodatage.nullable(),
  has_token: z.boolean(),
  /** The vault holds a token for this connector but cannot decrypt it (key changed): not the same as no token. */
  token_unreadable: z.boolean().optional(),
  /** Token imported from the sandbox, to be verified by its owner before it serves. */
  to_verify: z.boolean().optional(),
});
export type GitConnector = z.infer<typeof gitConnectorSchema>;
export const gitConnectorsResponseSchema = z.object({
  connectors: z.array(gitConnectorSchema),
  provider_types: z.array(z.string()),
});

/** `null` stands for an absent optional field (`path`: the whole host). */
export const gitConnectorBodySchema = z.object({
  provider_type: z.string(),
  host: z.string(),
  path: z.string().nullable().optional(),
  token: z.string(),
  api_base: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
});
/** Partial update: an absent field is unchanged; `null` clears a text field, keeps `path` and `token`. */
export const gitConnectorUpdateBodySchema = z.object({
  provider_type: z.string().nullable().optional(),
  host: z.string().nullable().optional(),
  path: z.string().nullable().optional(),
  token: z.string().nullable().optional(),
  api_base: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
});
export const gitConnectorCreatedResponseSchema = z.object({ ok: z.literal(true), id: entier });

/** Repos visible to the token; outside the SSRF guard or API absent: `{ok: false, error}`. */
export const gitConnectorReposResponseSchema = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
  host: z.string().optional(),
  repos: z.array(dictionnaire).optional(),
});
export const gitConnectorTestResponseSchema = z.looseObject({
  ok: z.boolean(),
  error: z.string().optional(),
  hint: z.string().optional(),
  host: z.string().optional(),
  api_base: z.string().optional(),
});
