// SPDX-License-Identifier: MIT
/** packages/db/src/schema/secrets.ts — table definitions of the secrets domain. */
import type { Table } from "../schema";

export const vaultSecrets: Table = {
  name: "vault_secrets",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", default: null },
    { name: "kind", type: "text", null: false },
    { name: "name", type: "text", null: false },
    { name: "scope_json", type: "text", null: false, default: "{}" },
    { name: "username", type: "text", default: null },
    { name: "secret_enc", type: "text", null: false },
    { name: "kid", type: "text", null: false },
    { name: "version", type: "int", null: false, default: 1 },
    { name: "state", type: "text", null: false, default: "active" },
    { name: "policy_json", type: "text", null: false, default: "{}" },
    { name: "meta_json", type: "text", null: false, default: "{}" },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
    { name: "rotated_at", type: "real", default: null },
    { name: "last_used_at", type: "real", default: null },
    { name: "use_count", type: "int", null: false, default: 0 },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [{ name: "idx_vault_secrets_owner_name", cols: ["(COALESCE(user_id, 0))", "name"], unique: true }],
};
