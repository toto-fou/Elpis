// SPDX-License-Identifier: MIT
/** packages/db/src/schema/connectors.ts — table definitions of the connectors domain. */
import type { Table } from "../schema";

export const gitConnectors: Table = {
  name: "git_connectors",
  cols: [
    { name: "id", type: "id" },
    { name: "owner_user_id", type: "int", null: false },
    { name: "provider_type", type: "text", null: false },
    { name: "host", type: "text", null: false },
    { name: "api_base", type: "text", null: false, default: "" },
    { name: "label", type: "text", null: false, default: "" },
    { name: "username", type: "text", null: false, default: "" },
    { name: "token_enc", type: "text", null: false },
    { name: "token_scheme", type: "text", null: false, default: "plain" },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
    { name: "last_used", type: "real" },
    { name: "secret_id", type: "int", default: null },
    { name: "path", type: "text" },
  ],
  fks: [{ cols: ["owner_user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_gitconn_owner_host", cols: ["owner_user_id", "host"] },
    { name: "idx_gitconn_owner_host_path", cols: ["owner_user_id", "host", "path"], unique: true },
  ],
};

export const llmConnectors: Table = {
  name: "llm_connectors",
  cols: [
    { name: "id", type: "id" },
    { name: "owner_user_id", type: "int" },
    { name: "scope", type: "text", null: false, default: "user" },
    { name: "provider_type", type: "text", null: false },
    { name: "wire", type: "text", null: false, default: "openai" },
    { name: "label", type: "text", null: false, default: "" },
    { name: "base_url", type: "text", null: false, default: "" },
    { name: "api_key_enc", type: "text", null: false, default: "" },
    { name: "key_scheme", type: "text", null: false, default: "fernet" },
    { name: "default_model", type: "text", null: false, default: "" },
    { name: "models_json", type: "text", null: false, default: "" },
    { name: "enabled", type: "int", null: false, default: 1 },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
    { name: "last_used", type: "real" },
    { name: "context_window", type: "int" },
    { name: "max_models", type: "int" },
    { name: "max_concurrency", type: "int" },
    { name: "secret_id", type: "int", default: null },
  ],
  fks: [{ cols: ["owner_user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_llmconn_scope", cols: ["scope"] },
    { name: "idx_llmconn_owner", cols: ["owner_user_id"] },
  ],
};

export const llmEnginePolicies: Table = {
  name: "llm_engine_policies",
  cols: [
    { name: "principal_type", type: "text", null: false, check: "principal_type IN ('user', 'group')" },
    { name: "principal_id", type: "int", null: false },
    { name: "engine_keys", type: "text" },
    { name: "can_manage_models", type: "int" },
    { name: "updated_at", type: "real", null: false },
  ],
  pk: ["principal_type", "principal_id"],
};

export const mcpSharedServers: Table = {
  name: "mcp_shared_servers",
  cols: [
    { name: "id", type: "id" },
    { name: "name", type: "text", null: false, default: "" },
    { name: "type", type: "text", null: false, default: "sse" },
    { name: "url", type: "text", null: false, default: "" },
    { name: "command", type: "text", null: false, default: "" },
    { name: "auth_mode", type: "text", null: false, default: "" },
    { name: "auth_user", type: "text", null: false, default: "" },
    { name: "auth_enc", type: "text", null: false, default: "" },
    { name: "key_scheme", type: "text", null: false, default: "fernet" },
    { name: "enabled", type: "int", null: false, default: 1 },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
    { name: "headers_enc", type: "text", null: false, default: "" },
    { name: "env_enc", type: "text", null: false, default: "" },
    { name: "extra_scheme", type: "text", null: false, default: "plain" },
    { name: "secret_id", type: "int", default: null },
    { name: "secret_error", type: "text", null: false, default: "" },
  ],
  indexes: [{ name: "idx_mcpshared_enabled", cols: ["enabled"] }],
};
