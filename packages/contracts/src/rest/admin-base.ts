// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-base.ts — console: database (state, saved target, test, simulation, switch to PostgreSQL or back to SQLite, job under way). */
import { z } from "zod";

import { dictionnaire, entier } from "./commun";

export const schemaCibleEnregistree = z.object({
  backend: z.string(),
  host: z.string(),
  port: entier.nullable(),
  name: z.string(),
  user: z.string(),
  tls: z.string(),
  /** True when a target waits for its switch; the password is never returned. */
  pending: z.boolean(),
  password_present: z.boolean(),
});
/** The step of a switch, which the interface names; `subject`: the number of answers waited for, or the table being copied. */
export const schemaDatabaseStep = z.enum(["preparing", "waiting", "transfer", "copy", "reloading"]);
export type DatabaseStep = z.infer<typeof schemaDatabaseStep>;
export const schemaEtatTacheBase = z.looseObject({
  state: z.string(),
  step: schemaDatabaseStep.optional().catch(undefined),
  subject: z.string().nullable().optional().catch(undefined),
});
export const schemaReponseBase = z.object({
  /** The active database, or `{error}` when it does not answer. */
  active: z.looseObject({
    backend: z.string().optional(),
    location: z.string().optional(),
    generation: entier.optional(),
    version: z.string().optional(),
    size_bytes: entier.optional(),
    migrations: entier.optional(),
    last_migration: z.string().nullable().optional(),
    pending_migrations: z.array(z.string()).optional(),
    pool: dictionnaire.nullable().optional(),
    error: z.string().optional(),
  }),
  saved: schemaCibleEnregistree,
  env: z.array(z.string()),
  job: schemaEtatTacheBase,
});
export type ReponseBase = z.infer<typeof schemaReponseBase>;

/** An empty `password` keeps the saved secret; `port` absent, `null` or 0 is 5432. */
export const schemaCorpsCibleBase = z.object({
  backend: z.enum(["postgres", "postgresql"]),
  host: z.string(),
  name: z.string(),
  user: z.string(),
  port: entier.nullable().optional(),
  tls: z.enum(["off", "require", "verify"]).optional(),
  password: z.string().optional(),
});
export type CorpsCibleBase = z.infer<typeof schemaCorpsCibleBase>;
export const schemaReponseEnregistrementBase = z.object({
  ok: z.literal(true),
  saved: schemaCibleEnregistree,
});
/** Test or simulation: detailed success of the transfer engine, or `{ok: false, error}`. */
export const schemaReponseEssaiBase = z.looseObject({ ok: z.boolean(), error: z.string().optional() });
export const schemaReponseTacheBase = schemaEtatTacheBase;
