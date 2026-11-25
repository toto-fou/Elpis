// SPDX-License-Identifier: MIT
/** packages/db/src/schema/system.ts — table definitions of the system domain. */
import type { Table } from "../schema";

export const notifications: Table = {
  name: "notifications",
  cols: [
    { name: "id", type: "id" },
    { name: "owner_user_id", type: "int", null: false },
    { name: "kind", type: "text", null: false },
    { name: "title", type: "text", null: false },
    { name: "body", type: "text", default: "" },
    { name: "ref_type", type: "text", default: "" },
    { name: "ref_id", type: "int", types: { postgres: "text" } },
    { name: "read_at", type: "real" },
    { name: "created_at", type: "real", null: false },
  ],
  fks: [{ cols: ["owner_user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [{ name: "idx_notif_user_unread", cols: ["owner_user_id", "read_at", "created_at"] }],
};

export const schemaMigrations: Table = {
  name: "schema_migrations",
  cols: [
    { name: "id", type: "id" },
    { name: "name", type: "text", null: false, unique: true },
    { name: "applied_at", type: "real", null: false },
  ],
};

export const elpisLocks: Table = {
  name: "elpis_locks",
  cols: [{ name: "name", type: "text", primary: true }],
  only: ["postgres"],
};
