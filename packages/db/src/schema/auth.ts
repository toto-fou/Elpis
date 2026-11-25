// SPDX-License-Identifier: MIT
/** packages/db/src/schema/auth.ts — table definitions of the auth domain. */
import type { Table } from "../schema";

export const oauthClients: Table = {
  name: "oauth_clients",
  cols: [
    { name: "client_id", type: "text", primary: true },
    { name: "kind", type: "text", null: false, default: "dcr" },
    { name: "name", type: "text", null: false, default: "" },
    { name: "secret_hash", type: "text", null: false, default: "" },
    { name: "auth_method", type: "text", null: false, default: "none" },
    { name: "redirect_uris", type: "text", null: false, default: "[]" },
    { name: "metadata", type: "text", null: false, default: "{}" },
    { name: "created_at", type: "real", null: false },
    { name: "fetched_at", type: "real" },
    { name: "last_used_at", type: "real" },
  ],
};

export const oauthCodes: Table = {
  name: "oauth_codes",
  cols: [
    { name: "code_hash", type: "text", primary: true },
    { name: "client_id", type: "text", null: false },
    { name: "user_id", type: "int", null: false },
    { name: "grant_id", type: "text", null: false },
    { name: "redirect_uri", type: "text", null: false, default: "" },
    { name: "code_challenge", type: "text", null: false, default: "" },
    { name: "resource", type: "text", null: false, default: "" },
    { name: "families", type: "text", null: false, default: "" },
    { name: "created_at", type: "real", null: false },
    { name: "expires_at", type: "real", null: false },
    { name: "used_at", type: "real" },
  ],
  fks: [
    { cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["client_id"], table: "oauth_clients", refCols: ["client_id"], onDelete: "CASCADE" },
  ],
  indexes: [{ name: "idx_oauth_codes_expires", cols: ["expires_at"] }],
};

export const oauthTokens: Table = {
  name: "oauth_tokens",
  cols: [
    { name: "id", type: "id" },
    { name: "grant_id", type: "text", null: false },
    { name: "user_id", type: "int", null: false },
    { name: "client_id", type: "text", null: false },
    { name: "kind", type: "text", null: false },
    { name: "token_hash", type: "text", null: false, unique: true },
    { name: "families", type: "text", null: false, default: "" },
    { name: "resource", type: "text", null: false, default: "" },
    { name: "created_at", type: "real", null: false },
    { name: "expires_at", type: "real", null: false },
    { name: "used_at", type: "real" },
    { name: "revoked_at", type: "real" },
    { name: "last_used_at", type: "real" },
  ],
  fks: [
    { cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["client_id"], table: "oauth_clients", refCols: ["client_id"], onDelete: "CASCADE" },
  ],
  indexes: [
    { name: "idx_oauth_tokens_grant", cols: ["grant_id"] },
    { name: "idx_oauth_tokens_user", cols: ["user_id", "kind"] },
  ],
};

export const userIdentities: Table = {
  name: "user_identities",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", null: false },
    { name: "provider_id", type: "text", null: false },
    { name: "subject", type: "text", null: false },
    { name: "issuer", type: "text", null: false, default: "" },
    { name: "ext_username", type: "text", default: null },
    { name: "linked_by", type: "text", null: false, default: "" },
    { name: "linked_at", type: "real", null: false },
    { name: "checked_at", type: "real", default: 0 },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_user_identities_subject", cols: ["provider_id", "subject"], unique: true },
    { name: "idx_user_identities_user", cols: ["user_id"], unique: true },
  ],
};

export const authProviderState: Table = {
  name: "auth_provider_state",
  cols: [
    { name: "provider_id", type: "text", primary: true },
    { name: "tested_hash", type: "text", default: null },
  ],
};

export const authPrelinks: Table = {
  name: "auth_prelinks",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", null: false },
    { name: "provider_id", type: "text", null: false },
    { name: "expected", type: "text", null: false },
    { name: "waiver", type: "int", null: false, default: 0 },
    { name: "created_by", type: "int", null: false, default: 0 },
    { name: "created_at", type: "real", null: false },
    { name: "expires_at", type: "real", null: false },
    { name: "issuer", type: "text", null: false, default: "" },
    { name: "admin_confirmed", type: "int", null: false, default: 0 },
    { name: "attempts", type: "int", null: false, default: 0 },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_auth_prelinks_user", cols: ["user_id"], unique: true },
    { name: "idx_auth_prelinks_expected", cols: ["provider_id", "expected"], unique: true },
  ],
};

export const authFlows: Table = {
  name: "auth_flows",
  cols: [
    { name: "state_hash", type: "text", primary: true },
    { name: "provider_id", type: "text", null: false },
    { name: "browser_hash", type: "text", null: false },
    { name: "ip_hash", type: "text", null: false, default: "" },
    { name: "nonce", type: "text", null: false, default: "" },
    { name: "code_verifier", type: "text", null: false, default: "" },
    { name: "target", type: "text", null: false, default: "app" },
    { name: "oauth_next", type: "text", default: null },
    { name: "trial_admin", type: "int", default: null },
    { name: "stage", type: "text", null: false, default: "auth" },
    { name: "prelink_id", type: "int", default: null },
    { name: "profile_json", type: "text", default: null },
    { name: "created_at", type: "real", null: false },
    { name: "expires_at", type: "real", null: false },
  ],
  indexes: [
    { name: "idx_auth_flows_provider", cols: ["provider_id"] },
    { name: "idx_auth_flows_ip", cols: ["ip_hash"] },
    { name: "idx_auth_flows_expires", cols: ["expires_at"] },
  ],
};

export const authExtSessions: Table = {
  name: "auth_ext_sessions",
  cols: [
    { name: "sid", type: "text", primary: true },
    { name: "user_id", type: "int", null: false },
    { name: "provider_id", type: "text", null: false },
    { name: "idp_sid", type: "text", default: null },
    { name: "subject", type: "text", null: false },
    { name: "id_token_enc", type: "text", default: null },
    { name: "expires_at", type: "real", null: false },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_auth_ext_sessions_idp", cols: ["provider_id", "idp_sid"] },
    { name: "idx_auth_ext_sessions_subject", cols: ["provider_id", "subject"] },
    { name: "idx_auth_ext_sessions_expires", cols: ["expires_at"] },
  ],
};

export const authTrials: Table = {
  name: "auth_trials",
  cols: [
    { name: "provider_id", type: "text", primary: true },
    { name: "result_json", type: "text", null: false },
  ],
};
