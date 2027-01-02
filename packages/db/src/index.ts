// SPDX-License-Identifier: MIT
/** packages/db/src/index.ts — entry point: opening a SQLite or PostgreSQL database, dialects, errors. */
export * from "./ouvrir";
export * from "./startup";
export { parseMaintenanceFlag } from "./maintenance-flag-schema";
export type { MaintenanceFlag } from "./maintenance-flag-schema";

export { apresValidation } from "./base";
export type { Base, Executeur, Ligne, Valeur } from "./base";
export * from "./dialecte";
export * from "./erreurs";
export {
  createAll,
  ensureTables,
  pgFtsDocument,
  hasTable,
  isFresh,
  MIGRATIONS_PYTHON,
  q,
  tableColumns,
  tableNames,
  TABLES,
} from "./schema";
export type { Table } from "./schema";
export * from "./init";
export * from "./migration";
export * from "./coffre-llm-images";
export * from "./coffre-git";
export * from "./portee-git";
export * from "./connexion-entreprise";
export * from "./retrait-remote-code";
export * from "./untitled-chats";
export * from "./project-public-ids";
export * from "./access-rules";
export * from "./migrations-db";
