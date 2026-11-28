// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/token-claims-schema.ts — what the tool service knows of a bearer token: the claims its verifier attaches, and the grant a `dlg_` delegation carries. */
import { z } from "zod";

/** Claims of an access token; unknown keys are not carried. A claim of another type is a malformed token, never a default. */
export const tokenClaimsSchema = z.object({
  client_id: z.string().optional(),
  username: z.string().optional(),
  trusted_meta: z.boolean().optional(),
  client_kind: z.string().optional(),
  delegated: z.boolean().optional(),
  user_id: z.number().int().optional(),
  families: z.array(z.string()).optional(),
  scopes: z.array(z.string()).optional(),
});

export type TokenClaims = z.infer<typeof tokenClaimsSchema>;

/** The claims of a token as the transport hands them over; throws (the call is refused) when they do not read, without quoting them. */
export function parseTokenClaims(raw: unknown): TokenClaims {
  const parsed = tokenClaimsSchema.safeParse(raw);
  if (!parsed.success) throw new Error("token claims unreadable");
  return parsed.data;
}

/** What `delegationToken` signs: account, user id, client kind and permitted families. */
export const delegatedGrantSchema = z.object({
  sub: z.string(),
  uid: z.number().int(),
  kind: z.string(),
  families: z.array(z.string()),
});

export type DelegatedGrant = z.infer<typeof delegatedGrantSchema>;
