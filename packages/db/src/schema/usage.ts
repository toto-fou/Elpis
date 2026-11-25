// SPDX-License-Identifier: MIT
/** packages/db/src/schema/usage.ts — table definitions of the usage domain. */
import type { Table } from "../schema";

export const dailyUsageReports: Table = {
  name: "daily_usage_reports",
  cols: [
    { name: "date", type: "text", primary: true },
    { name: "payload_json", type: "text", null: false },
    { name: "created_at", type: "real", null: false },
  ],
  indexes: [{ name: "idx_daily_reports_created", cols: ["created_at DESC"] }],
};

export const llmCalls: Table = {
  name: "llm_calls",
  cols: [
    { name: "id", type: "id" },
    { name: "ts", type: "real", null: false },
    { name: "req_id", type: "text", default: null },
    { name: "user_id", type: "int", default: null },
    { name: "chat_id", type: "text", default: null },
    { name: "model", type: "text", default: null },
    { name: "path", type: "text", default: null },
    { name: "status", type: "text", null: false, default: "ok" },
    { name: "finish_reason", type: "text", default: null },
    { name: "prompt_tokens", type: "int", default: null },
    { name: "completion_tokens", type: "int", default: null },
    { name: "duration_ms", type: "int", default: null },
    { name: "n_messages", type: "int", default: null },
    { name: "n_tool_calls", type: "int", default: null },
    { name: "request_json", type: "text", default: null },
    { name: "response_json", type: "text", default: null },
    { name: "error", type: "text", default: null },
  ],
  indexes: [
    { name: "idx_llm_calls_status", cols: ["status", "ts DESC"], where: "status != 'ok'" },
    { name: "idx_llm_calls_user", cols: ["user_id", "ts DESC"] },
    { name: "idx_llm_calls_ts", cols: ["ts DESC"] },
  ],
};

export const metricEvents: Table = {
  name: "metric_events",
  cols: [
    { name: "id", type: "id" },
    { name: "event_type", type: "text", null: false },
    { name: "value", type: "real" },
    { name: "tags_json", type: "text" },
    { name: "created_at", type: "real", null: false },
    { name: "user_id", type: "int" },
  ],
  indexes: [{ name: "idx_metrics_type_date", cols: ["event_type", "created_at DESC"] }],
};

export const toolCallMetrics: Table = {
  name: "tool_call_metrics",
  cols: [
    { name: "id", type: "id" },
    { name: "run_id", type: "text", null: false },
    { name: "user_id", type: "int", null: false },
    { name: "pipeline_id", type: "int", default: null },
    { name: "node_id", type: "text", default: null },
    { name: "member_id", type: "text", default: null },
    { name: "tool_name", type: "text", null: false },
    { name: "server_name", type: "text", default: null },
    { name: "status", type: "text", null: false, default: "success" },
    { name: "duration_ms", type: "int", null: false, default: 0 },
    { name: "error_short", type: "text", default: null },
    { name: "ts", type: "real", null: false },
    { name: "call_id", type: "text", default: null },
    { name: "started_at", type: "real", default: null },
    { name: "category", type: "text", default: null },
    { name: "exit_code", type: "int", default: null },
    { name: "args_bytes", type: "int", default: null },
    { name: "result_bytes", type: "int", default: null },
  ],
  indexes: [
    { name: "idx_tcm_ts", cols: ["ts"] },
    { name: "idx_tcm_status", cols: ["status", "ts DESC"], where: "status != 'success'" },
    { name: "idx_tcm_tool", cols: ["tool_name", "ts DESC"] },
    { name: "idx_tcm_user", cols: ["user_id", "ts DESC"] },
    { name: "idx_tcm_run", cols: ["run_id", "ts"] },
  ],
};

export const usageEvents: Table = {
  name: "usage_events",
  cols: [
    { name: "id", type: "id" },
    { name: "ts", type: "real", null: false },
    { name: "user_id", type: "int" },
    { name: "source", type: "text", null: false, default: "unknown" },
    { name: "origin_id", type: "text", null: false, default: "" },
    { name: "parent_id", type: "text", null: false, default: "" },
    { name: "model", type: "text", null: false, default: "" },
    { name: "connector", type: "text", null: false, default: "" },
    { name: "path", type: "text", null: false, default: "" },
    { name: "input_tokens", type: "int", null: false, default: 0 },
    { name: "output_tokens", type: "int", null: false, default: 0 },
    { name: "submitted_tokens", type: "int", null: false, default: 0 },
    { name: "cache_read_tokens", type: "int", null: false, default: 0 },
    { name: "cache_creation_tokens", type: "int", null: false, default: 0 },
    { name: "duration_ms", type: "int", null: false, default: 0 },
    { name: "iterations", type: "int", null: false, default: 0 },
    { name: "status", type: "text", null: false, default: "ok" },
    { name: "error_kind", type: "text", null: false, default: "" },
    { name: "thinking_tokens", type: "int", null: false, default: 0 },
    { name: "run_id", type: "text", null: false, default: "" },
    { name: "tool_tokens", type: "int", null: false, default: 0 },
    { name: "cache_reported_calls", type: "int", null: false, default: 0 },
    { name: "cache_hit_calls", type: "int", null: false, default: 0 },
  ],
  indexes: [
    { name: "idx_usage_status_ts", cols: ["status", "ts DESC"], where: "status != 'ok'" },
    { name: "idx_usage_model_ts", cols: ["model", "ts DESC"] },
    { name: "idx_usage_source_ts", cols: ["source", "ts DESC"] },
    { name: "idx_usage_user_ts", cols: ["user_id", "ts DESC"] },
    { name: "idx_usage_ts", cols: ["ts DESC"] },
    { name: "idx_usage_run", cols: ["run_id"] },
  ],
};
