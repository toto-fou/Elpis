// SPDX-License-Identifier: MIT
/** packages/db/src/migration.ts — TS migrations: name registry known to every process, contract of an implementation (passed by the process that applies it), ports to the vault and to the former Fernet encryption, deferral. */
import type { Base, Executeur } from "./base";

/** Registry of TS migrations, in order, numbered after the earlier migrations: a new database receives them all stamped, whichever process creates it. */
export const MIGRATIONS_TS: readonly string[] = [
  "0027_vault_git",
  "0028_vault_llm_images",
  "0029_vault_mcp",
  "0030_git_account_scope",
  "0031_remove_remote_code",
  "0032_connexion_entreprise",
  "0033_untitled_chats",
  "0034_project_public_ids",
  "0035_access_rules",
];

/** Notes of a migration for the startup log (never a secret). */
export interface NotesMigration {
  infos?: readonly string[];
  avertissements?: readonly string[];
}

/** Secret moved into the vault by a migration (no policy: the vault's defaults). */
export interface SecretARanger {
  proprietaire: number | null;
  genre: string;
  nom: string;
  portee: Record<string, unknown>;
  valeur: string;
  username?: string | null;
  politique?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

/** The core's vault, passed by main; vault key unavailable: its methods throw, nothing is written. */
export interface PortCoffre {
  /** Secret stored in `x` as `creerSecret` creates it (same AAD), `vault.secret.created` written after the commit; returns its id, or `null` if the vault's rules refuse it (name, scope, value). */
  ranger(x: Executeur, s: SecretARanger): Promise<number | null>;
  /** Vault ciphertext outside `vault_secrets` (webhook secret of a routine), same key and same fallback rule; `aad` tied to its use. */
  chiffrer(x: Executeur, valeur: string, aad: string): Promise<string>;
}

/** Fernet token of the master key opened: plaintext, missing key (never created: retry at the next start) or unreadable token. */
export type LectureFernet = { clair: string } | { erreur: "cle_absente" | "illisible" };

/** Former Fernet encryption (master key), never creating a key. */
export interface PortFernet {
  ouvrir(jeton: string): LectureFernet;
}

/** Ports passed by the process that applies the migrations, also the context of a migration; absent: `null` (a migration that needs one throws `MigrationDifferee`). */
export interface PortsMigration {
  readonly coffre: PortCoffre | null;
  readonly fernet: PortFernet | null;
}
export type ContexteMigration = PortsMigration;

export interface Migration {
  /** Registry name (`MIGRATIONS_TS`). */
  readonly name: string;
  /** Tables from which it erases old values, compacted by main afterwards (`VACUUM FULL` on PostgreSQL). */
  readonly tables: readonly string[];
  /** `x`: the migration's transaction; `base`: the same database, whose nested transactions become savepoints; security log through `apresValidation`. */
  migrer(x: Executeur, base: Base, ctx: ContexteMigration): Promise<void | NotesMigration>;
}

/** Migration left to another process (main, which has the vault): neither applied nor stamped here, with no error. */
export class MigrationDifferee extends Error {
  override name = "MigrationDifferee";
}
