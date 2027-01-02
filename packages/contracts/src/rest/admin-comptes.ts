// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-comptes.ts — console: accounts, groups, accesses given to an account, OAuth clients. */
import { z } from "zod";

import { dictionnaire, entier, horodatage } from "./commun";
import { schemaIdentiteCompte } from "./admin-rattachement";
import { schemaRole } from "./session";

export const schemaCorpsCreationCompte = z.object({
  username: z.string(),
  password: z.string(),
  role: schemaRole.optional(),
  group_ids: z.array(entier).optional(),
});
export const schemaCorpsRoleCompte = z.object({ role: schemaRole });
/** `role` is returned as received. */
export const schemaReponseRoleCompte = z.object({ ok: z.literal(true), role: schemaRole });
export const schemaCorpsReinitialisationMotDePasse = z.object({
  target_id: entier,
  new_password: z.string(),
});
/** `propagated` false: main did not receive the event, running executions stop at their next step. */
export const schemaReponseSuspension = z.object({
  ok: z.literal(true),
  propagated: z.boolean(),
  tokens_revoked: z.number().int(),
  oauth_revoked: z.number().int(),
});
export const schemaReponseSuppressionCompte = z.object({
  ok: z.literal(true),
  sandbox_deleted: z.boolean(),
  sandbox_error: z.string().optional(),
});

export const schemaProfilReseau = z.object({
  id: z.string(),
  name: z.string(),
  mode: z.string(),
  ips: z.array(z.string()),
  description: z.string(),
  domains: z.array(z.string()),
  ports: z.array(z.unknown()),
  dns: z.array(z.string()),
  /** Protections of an open profile (metadata, local network, host); absent: not ticked. */
  block_metadata: z.boolean().optional(),
  block_lan: z.boolean().optional(),
  block_host: z.boolean().optional(),
  /** Git rule of the profile: `all` (absent), `servers` (`git_servers`: `host[:port][/organization]`), `accounts` or `none`. */
  git_access: z.string().optional(),
  git_servers: z.array(z.string()).optional(),
});
export const schemaCompteConsole = z.object({
  id: entier,
  username: z.string(),
  is_admin: entier,
  created_at: horodatage,
  avatar: z.string().nullable(),
  suspended_at: horodatage,
  suspended_by: z.string().nullable(),
  /** 0: never signed in. */
  last_login_at: horodatage,
  group_names: z.string(),
  group_ids: z.array(entier),
  sandbox_used_mb: z.number(),
  /** Its files on the server. */
  sandbox_dir: z.string(),
  /** Linked external identity, `null` for a local account. */
  identity: schemaIdentiteCompte.nullable().default(null),
  /** False for an account without a local password (it signs in through its provider). */
  has_local_password: z.boolean().default(true),
  /** True when the role comes from this account's provider: it cannot be changed by hand. */
  role_managed: z.boolean().default(false),
});
export type CompteConsole = z.infer<typeof schemaCompteConsole>;
export const schemaReponseComptesConsole = z.object({ users: z.array(schemaCompteConsole) });

export const schemaReponseAccesCompte = z.object({
  tokens: z.array(
    z.object({
      id: entier,
      kind: z.string(),
      name: z.string(),
      families: z.array(z.string()),
      created_at: horodatage,
      expires_at: horodatage.nullable(),
      last_used_at: horodatage.nullable(),
    }),
  ),
  grants: z.array(
    z.object({
      grant_id: z.string().nullable(),
      client_name: z.string().nullable(),
      families: z.array(z.string()).nullable(),
      created_at: horodatage.nullable(),
      last_used_at: horodatage.nullable(),
    }),
  ),
});
export const schemaReponseRevocationAcces = z.object({
  ok: z.literal(true),
  tokens: entier,
  oauth: entier,
});

export const schemaGroupeConsole = z.object({
  id: entier,
  name: z.string(),
  description: z.string().nullable(),
  created_at: horodatage,
  member_count: entier,
});
export const schemaReponseGroupesConsole = z.object({ groups: z.array(schemaGroupeConsole) });
export const schemaCorpsGroupe = z.object({ name: z.string(), description: z.string().optional() });
export const schemaReponseGroupeCree = z.object({ ok: z.literal(true), id: entier });
export const schemaCorpsGroupesCompte = z.object({ group_ids: z.array(entier) });
export const schemaReponseGroupesCompte = z.object({ ok: z.literal(true), group_ids: z.array(entier) });

export const schemaClientOauth = z.object({
  client_id: z.string(),
  kind: z.string(),
  name: z.string(),
  has_secret: z.boolean(),
  auth_method: z.string(),
  redirect_uris: z.array(z.string()),
  metadata: dictionnaire,
  created_at: horodatage,
  fetched_at: horodatage.nullable(),
  last_used_at: horodatage.nullable(),
  grants: entier,
  age_days: entier,
});
export const schemaReponseClientsOauth = z.object({ items: z.array(schemaClientOauth) });
