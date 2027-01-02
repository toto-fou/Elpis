// SPDX-License-Identifier: MIT
/** packages/db/src/schema/accounts.ts — table definitions of the accounts domain. */
import type { Table } from "./model";

export const users: Table = {
  name: "users",
  cols: [
    { name: "id", type: "id" },
    { name: "username", type: "text", null: false, unique: true },
    { name: "pass_salt", type: "text", null: false },
    { name: "pass_hash", type: "text", null: false },
    { name: "created_at", type: "real", null: false },
    { name: "is_admin", type: "int", default: 0 },
    { name: "avatar", type: "text" },
    { name: "settings_json", type: "text" },
    { name: "must_change_pwd", type: "int", default: 0 },
    { name: "session_min_ts", type: "real", default: 0 },
    { name: "suspended_at", type: "real", default: 0 },
    { name: "suspended_by", type: "text" },
    { name: "last_login_at", type: "real", default: 0 },
  ],
};

export const groups: Table = {
  name: "groups",
  cols: [
    { name: "id", type: "id" },
    { name: "name", type: "text", null: false, unique: true },
    { name: "description", type: "text" },
    { name: "created_at", type: "real", null: false },
  ],
};

export const revokedSessions: Table = {
  name: "revoked_sessions",
  cols: [
    { name: "sid", type: "text", primary: true },
    { name: "user_id", type: "int" },
    { name: "revoked_at", type: "real", null: false },
    { name: "expires_at", type: "real", default: 0 },
  ],
  indexes: [{ name: "idx_revoked_sessions_expires", cols: ["expires_at"] }],
};

export const userGroups: Table = {
  name: "user_groups",
  cols: [
    { name: "user_id", type: "int", null: false },
    { name: "group_id", type: "int", null: false },
  ],
  pk: ["user_id", "group_id"],
  fks: [
    { cols: ["group_id"], table: "groups", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" },
  ],
  indexes: [
    { name: "idx_user_groups_group", cols: ["group_id"] },
    { name: "idx_user_groups_user", cols: ["user_id"] },
  ],
};

/** Rules of the rights of an account (`@elpis/contracts`, rights.ts), as JSON; `holder`: `everyone`, `group:<id>` or `user:<id>`. */
export const accessRules: Table = {
  name: "access_rules",
  cols: [
    { name: "holder", type: "text", primary: true },
    { name: "rules", type: "text", null: false },
  ],
};
