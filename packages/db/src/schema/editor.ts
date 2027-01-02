// SPDX-License-Identifier: MIT
/** packages/db/src/schema/editor.ts — table definitions of the editor domain. */
import type { Table } from "./model";

export const editorActionCache: Table = {
  name: "editor_action_cache",
  cols: [
    { name: "scope", type: "text", null: false },
    { name: "query_norm", type: "text", null: false },
    { name: "auto_id", type: "text", null: false, default: "" },
    { name: "role", type: "text", null: false, default: "" },
    { name: "center_x", type: "int", default: null },
    { name: "center_y", type: "int", default: null },
    { name: "hits", type: "int", null: false, default: 1 },
    { name: "updated_at", type: "real", null: false },
  ],
  pk: ["scope", "query_norm"],
  indexes: [{ name: "idx_action_cache_age", cols: ["updated_at"] }],
};

export const editorRoutines: Table = {
  name: "editor_routines",
  cols: [
    { name: "id", type: "id" },
    { name: "owner_user_id", type: "int", null: false },
    { name: "name", type: "text", null: false },
    { name: "cron_expr", type: "text", null: false },
    { name: "model", type: "text", default: null },
    { name: "system_prompt", type: "text", null: false, default: "" },
    { name: "task_prompt", type: "text", null: false, default: "" },
    { name: "mcp_snapshot", type: "text", null: false, default: "[]" },
    { name: "skills", type: "text", null: false, default: "[]" },
    { name: "thinking_mode", type: "int", null: false, default: 0 },
    { name: "enabled", type: "int", null: false, default: 1 },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
    { name: "last_fire_minute", type: "text", default: null },
    { name: "runs_keep", type: "int", null: false, default: 0 },
    { name: "notify_on", type: "text", null: false, default: "all" },
    { name: "notify_keep", type: "int", null: false, default: 0 },
    { name: "webhook_enabled", type: "int", null: false, default: 0 },
    { name: "webhook_secret", type: "text", default: null },
    { name: "webhook_filter", type: "text", null: false, default: "{}" },
    { name: "trigger_after_id", type: "int", default: null },
    { name: "trigger_after_on", type: "text", null: false, default: "ok" },
    { name: "agents_enabled", type: "int", null: false, default: 0 },
    { name: "connector_id", type: "int", default: null },
    { name: "webhook_secret_enc", type: "text", default: null },
  ],
  fks: [{ cols: ["owner_user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_editor_routines_enabled", cols: ["enabled"], where: "enabled=1" },
    { name: "idx_editor_routines_owner", cols: ["owner_user_id"] },
  ],
};

export const editorRoutineRuns: Table = {
  name: "editor_routine_runs",
  cols: [
    { name: "id", type: "id" },
    { name: "routine_id", type: "int", null: false },
    { name: "owner_user_id", type: "int", null: false },
    { name: "status", type: "text", null: false, default: "running" },
    { name: "trigger", type: "text", null: false, default: "schedule" },
    { name: "started_at", type: "real", null: false },
    { name: "ended_at", type: "real", default: null },
    { name: "duration_ms", type: "int", default: null },
    { name: "input_tokens", type: "int", default: null },
    { name: "output_tokens", type: "int", default: null },
    { name: "summary", type: "text", default: null },
    { name: "error", type: "text", default: null },
    { name: "tool_limit_reached", type: "int", null: false, default: 0 },
    { name: "worker_boot_id", type: "text", default: null },
    { name: "heartbeat_at", type: "real", default: null },
    { name: "files", type: "text", null: false, default: "[]" },
  ],
  fks: [
    { cols: ["owner_user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["routine_id"], table: "editor_routines", refCols: ["id"], onDelete: "CASCADE" },
  ],
  indexes: [
    { name: "idx_editor_runs_running", cols: ["owner_user_id", "status"], where: "status='running'" },
    { name: "idx_editor_runs_waiting", cols: ["owner_user_id", "started_at"], where: "status='waiting'" },
    { name: "idx_editor_runs_routine", cols: ["routine_id", "started_at DESC"] },
    { name: "idx_editor_runs_started", cols: ["started_at DESC"] },
  ],
};

export const editorWebhookDeliveries: Table = {
  name: "editor_webhook_deliveries",
  cols: [
    { name: "delivery_id", type: "text", null: false },
    { name: "routine_id", type: "int", null: false },
    { name: "received_at", type: "real", null: false },
  ],
  pk: ["delivery_id", "routine_id"],
  indexes: [{ name: "idx_editor_webhook_deliveries_received", cols: ["received_at"] }],
};
