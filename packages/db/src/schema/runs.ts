// SPDX-License-Identifier: MIT
/** packages/db/src/schema/runs.ts — table definitions of the runs domain. */
import type { Table } from "../schema";

export const runs: Table = {
  name: "runs",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "kind", type: "text", null: false, default: "chat" },
    { name: "user_id", type: "int" },
    { name: "chat_id", type: "text", null: false, default: "" },
    { name: "routine_id", type: "int", default: null },
    { name: "parent_id", type: "text", null: false, default: "" },
    { name: "project_id", type: "int", default: null },
    { name: "model", type: "text", null: false, default: "" },
    { name: "engine", type: "text", null: false, default: "" },
    { name: "started_at", type: "real", null: false },
    { name: "ended_at", type: "real", default: null },
    { name: "status", type: "text", null: false, default: "running" },
    { name: "error_kind", type: "text", null: false, default: "" },
    { name: "input_tokens", type: "int", null: false, default: 0 },
    { name: "output_tokens", type: "int", null: false, default: 0 },
    { name: "cache_read_tokens", type: "int", null: false, default: 0 },
    { name: "cache_creation_tokens", type: "int", null: false, default: 0 },
    { name: "thinking_tokens", type: "int", null: false, default: 0 },
    { name: "llm_calls", type: "int", null: false, default: 0 },
    { name: "prefill_ms", type: "int", null: false, default: 0 },
    { name: "decode_ms", type: "int", null: false, default: 0 },
    { name: "wait_ms", type: "int", null: false, default: 0 },
    { name: "tool_calls", type: "int", null: false, default: 0 },
    { name: "tool_errors", type: "int", null: false, default: 0 },
    { name: "tool_families", type: "text", null: false, default: "{}" },
    { name: "files_changed", type: "int", null: false, default: 0 },
    { name: "sandbox_cpu_peak", type: "real", default: null },
    { name: "sandbox_mem_peak_mb", type: "real", default: null },
    { name: "tool_tokens", type: "int", null: false, default: 0 },
  ],
  indexes: [
    { name: "idx_runs_started", cols: ["started_at DESC"] },
    { name: "idx_runs_user", cols: ["user_id", "started_at DESC"] },
    { name: "idx_runs_chat", cols: ["chat_id", "started_at"] },
    { name: "idx_runs_parent", cols: ["parent_id"] },
    { name: "idx_runs_running", cols: ["status", "started_at"], where: "status = 'running'" },
  ],
};

export const sandboxPlacements: Table = {
  name: "sandbox_placements",
  cols: [
    { name: "user_id", type: "int", primary: true },
    { name: "host_id", type: "text", null: false },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
  ],
  indexes: [{ name: "idx_sandbox_placements_host", cols: ["host_id"] }],
};

export const terminalSessions: Table = {
  name: "terminal_sessions",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "uid", type: "int", null: false },
    { name: "tid", type: "int" },
    { name: "name", type: "text", null: false, default: "Terminal" },
    { name: "created_at", type: "int", null: false },
    { name: "last_connected_at", type: "int", null: false },
  ],
  indexes: [{ name: "idx_term_sessions_uid", cols: ["uid", "tid"] }],
};

export const toolTokens: Table = {
  name: "tool_tokens",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", null: false },
    { name: "kind", type: "text", null: false },
    { name: "name", type: "text", null: false, default: "" },
    { name: "token_hash", type: "text", null: false, unique: true },
    { name: "hint", type: "text", null: false, default: "" },
    { name: "families", type: "text", null: false, default: "" },
    { name: "created_at", type: "real", null: false },
    { name: "expires_at", type: "real" },
    { name: "last_used_at", type: "real" },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [{ name: "idx_tool_tokens_user", cols: ["user_id", "kind"] }],
};
