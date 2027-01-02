// SPDX-License-Identifier: MIT
/** packages/db/src/migrations-db.ts — the migration implementations living in db; their order is irrelevant, the order comes from MIGRATIONS_TS. */
import { MIGRATION_ACCESS_RULES } from "./access-rules";
import { MIGRATION_COFFRE_GIT } from "./coffre-git";
import { MIGRATION_COFFRE_LLM_IMAGES } from "./coffre-llm-images";
import { MIGRATION_CONNEXION_ENTREPRISE } from "./connexion-entreprise";
import type { Migration } from "./migration";
import { MIGRATION_PORTEE_GIT } from "./portee-git";
import { MIGRATION_PROJECT_PUBLIC_IDS } from "./project-public-ids";
import { MIGRATION_RETRAIT_REMOTE_CODE } from "./retrait-remote-code";
import { MIGRATION_UNTITLED_CHATS } from "./untitled-chats";

export const MIGRATIONS_DB: readonly Migration[] = [
  MIGRATION_COFFRE_GIT,
  MIGRATION_COFFRE_LLM_IMAGES,
  MIGRATION_PORTEE_GIT,
  MIGRATION_RETRAIT_REMOTE_CODE,
  MIGRATION_CONNEXION_ENTREPRISE,
  MIGRATION_UNTITLED_CHATS,
  MIGRATION_PROJECT_PUBLIC_IDS,
  MIGRATION_ACCESS_RULES,
];
