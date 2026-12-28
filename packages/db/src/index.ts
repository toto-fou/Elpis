// SPDX-License-Identifier: MIT
/** packages/db/src/index.ts — point d'entrée : ouverture d'une base SQLite ou PostgreSQL, dialectes, erreurs. */
export * from "./ouvrir";
export * from "./startup";
export { parseMaintenanceFlag } from "./maintenance-flag-schema";
export type { MaintenanceFlag } from "./maintenance-flag-schema";

export { apresValidation } from "./base";
export type { Base, Executeur, Ligne, Parametres, Resultat, StatsPool, Valeur } from "./base";
export type { ReglagesPostgres } from "./postgres";
export type { ReglagesSqlite } from "./sqlite";
export * from "./dialecte";
export * from "./erreurs";
export { firstWord, qmarkVersDollar, splitStatements } from "./sql";
export {
  addMissingColumns,
  BASELINE_COVERS,
  createAll,
  createIndexSql,
  createTableSql,
  ensureFts,
  ensureTables,
  ErreurSchema,
  pgFtsDocument,
  hasTable,
  isFresh,
  MIGRATIONS_PYTHON,
  q,
  tableColumns,
  tableNames,
  tableParNom,
  TABLES,
} from "./schema";
export type { Col, Fk, Index, RapportFts, RapportSchema, Table, TypeCol } from "./schema";
export * from "./init";
export * from "./migration";
export * from "./coffre-llm-images";
export * from "./coffre-git";
export * from "./portee-git";
export * from "./connexion-entreprise";
export * from "./retrait-remote-code";
export * from "./untitled-chats";
export * from "./project-public-ids";
export * from "./migrations-db";
