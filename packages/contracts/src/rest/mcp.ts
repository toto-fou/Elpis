// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/mcp.ts — MCP servers as the panel sees them: tool categories, manifest, shared library, "Test" button. */
import { z } from "zod";

import { entier } from "./commun";

export const schemaOutilCategorie = z.object({
  name: z.string(),
  title: z.string().optional(),
  read_only: z.boolean().optional(),
  description: z.string().optional(),
});
export const schemaCategorieOutils = z.looseObject({
  name: z.string(),
  label: z.string(),
  icon: z.string(),
  color: z.string(),
  hidden: z.boolean(),
  default_on: z.boolean(),
  tools: z.array(schemaOutilCategorie),
});
export const schemaReponseCategoriesMcp = z.object({
  ok: z.literal(true),
  categories: z.array(schemaCategorieOutils),
});

export const schemaServeurManifeste = z.object({
  name: z.string(),
  description: z.string(),
  type: z.string(),
  default_on: z.boolean(),
});
export const schemaReponseManifesteMcp = z.object({
  ok: z.literal(true),
  servers: z.array(schemaServeurManifeste),
});

/** Header or variable pair: the value is never returned, `has_value` only says that it exists. */
export const schemaPaireMasquee = z.object({
  name: z.string(),
  value: z.literal(""),
  has_value: z.boolean(),
});
/** View of an ordinary account: enough to recognise the server; the administrator view adds the detail, without secrets. */
export const schemaServeurPartage = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  enabled: z.boolean(),
  has_auth: z.boolean(),
  shared: z.literal(true),
  url: z.string().optional(),
  command: z.string().optional(),
  auth_mode: z.string().optional(),
  auth_user: z.string().optional(),
  created_at: z.number().optional(),
  updated_at: z.number().optional(),
  headers: z.array(schemaPaireMasquee).optional(),
  env: z.array(schemaPaireMasquee).optional(),
  /** Administrator view: vault secret unreadable (`undecryptable`, `key_unavailable`), removed (`missing`) or not carried over (`not_migrated`). */
  secret_error: z.string().optional(),
});
export type ServeurPartage = z.infer<typeof schemaServeurPartage>;
export const schemaReponseServeursPartages = z.object({
  ok: z.literal(true),
  servers: z.array(schemaServeurPartage),
});
export const schemaReponseServeurPartage = z.object({ ok: z.literal(true), server: schemaServeurPartage });

const schemaPaireMcp = z.object({ name: z.string(), value: z.string().optional() });
/** A shared server as the console writes it: the server trims the texts and reads `type` and `auth_mode` in any letter case (`type` absent, empty or `null`: SSE); a missing name is refused by the route. */
export const schemaCorpsServeurPartage = z.object({
  name: z.string().optional(),
  type: z.string().nullable().optional(),
  url: z.string().optional(),
  command: z.string().optional(),
  auth_mode: z.string().optional(),
  auth_user: z.string().optional(),
  auth_secret: z.string().optional(),
  headers: z.array(schemaPaireMcp).optional(),
  env: z.array(schemaPaireMcp).optional(),
  enabled: z.boolean().optional(),
});
export type CorpsServeurPartage = z.infer<typeof schemaCorpsServeurPartage>;

/** Server to try as it is typed: `id` names one already kept (a secret left empty is its own), `manifest` one that mcp.json declares; `detect` looks for the connection behind the address of a shared one. */
export const schemaCorpsTestMcp = z.looseObject({
  id: z.string().optional(),
  shared: z.boolean().optional(),
  manifest: z.string().optional(),
  detect: z.boolean().optional(),
  name: z.string().optional(),
  type: z.string().nullable().optional(),
  url: z.string().optional(),
  command: z.string().optional(),
});
/** Where a server was found behind its address. */
const foundAt = { type: z.string().optional(), url: z.string().optional() };
export const schemaReponseTestMcp = z.union([
  z.object({ ok: z.literal(true), tools: z.array(z.string()), ms: entier, ...foundAt }),
  z.object({ ok: z.literal(false), error: z.string(), ...foundAt }),
]);
