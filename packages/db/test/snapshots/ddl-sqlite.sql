-- ax_credentials
CREATE TABLE IF NOT EXISTS "ax_credentials" (
  "owner" TEXT NOT NULL DEFAULT '',
  "site" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "password" TEXT NOT NULL,
  "last_ok" REAL,
  "use_count" INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY ("owner", "site")
)
ADD "owner" TEXT NOT NULL DEFAULT ''
ADD "site" TEXT NOT NULL
ADD "username" TEXT NOT NULL
ADD "password" TEXT NOT NULL
ADD "last_ok" REAL
ADD "use_count" INTEGER NOT NULL DEFAULT 1

-- ax_nodes
CREATE TABLE IF NOT EXISTS "ax_nodes" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "site" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "parent_id" INTEGER,
  "node_type" TEXT NOT NULL,
  "region_tag" TEXT,
  "role" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "node_key" TEXT NOT NULL,
  "verified_count" INTEGER NOT NULL DEFAULT 0,
  "last_ok" REAL,
  "stale" INTEGER NOT NULL DEFAULT 0,
  "stale_at" REAL,
  UNIQUE ("site", "path", "parent_id", "node_key"),
  FOREIGN KEY ("parent_id") REFERENCES "ax_nodes"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_ax_nodes_parent" ON "ax_nodes" ("parent_id")
CREATE INDEX IF NOT EXISTS "idx_ax_nodes_site_path" ON "ax_nodes" ("site", "path", "stale")
ADD "site" TEXT NOT NULL
ADD "path" TEXT NOT NULL
ADD "parent_id" INTEGER
ADD "node_type" TEXT NOT NULL
ADD "region_tag" TEXT
ADD "role" TEXT NOT NULL
ADD "name" TEXT NOT NULL
ADD "node_key" TEXT NOT NULL
ADD "verified_count" INTEGER NOT NULL DEFAULT 0
ADD "last_ok" REAL
ADD "stale" INTEGER NOT NULL DEFAULT 0
ADD "stale_at" REAL

-- ax_selectors
CREATE TABLE IF NOT EXISTS "ax_selectors" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "node_id" INTEGER NOT NULL,
  "strategy" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "success_count" INTEGER NOT NULL DEFAULT 0,
  "failure_count" INTEGER NOT NULL DEFAULT 0,
  "last_ok" REAL,
  "last_fail" REAL,
  UNIQUE ("node_id", "strategy", "value"),
  FOREIGN KEY ("node_id") REFERENCES "ax_nodes"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_ax_sel_node" ON "ax_selectors" ("node_id")
ADD "node_id" INTEGER NOT NULL
ADD "strategy" TEXT NOT NULL
ADD "value" TEXT NOT NULL
ADD "success_count" INTEGER NOT NULL DEFAULT 0
ADD "failure_count" INTEGER NOT NULL DEFAULT 0
ADD "last_ok" REAL
ADD "last_fail" REAL

-- ax_transitions
CREATE TABLE IF NOT EXISTS "ax_transitions" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "site" TEXT NOT NULL,
  "from_path" TEXT NOT NULL,
  "action_node_id" INTEGER NOT NULL,
  "to_path" TEXT NOT NULL,
  "verified_count" INTEGER NOT NULL DEFAULT 1,
  "last_ok" REAL,
  UNIQUE ("site", "from_path", "action_node_id", "to_path"),
  FOREIGN KEY ("action_node_id") REFERENCES "ax_nodes"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_ax_trans_to" ON "ax_transitions" ("site", "to_path")
CREATE INDEX IF NOT EXISTS "idx_ax_trans_from" ON "ax_transitions" ("site", "from_path")
ADD "site" TEXT NOT NULL
ADD "from_path" TEXT NOT NULL
ADD "action_node_id" INTEGER NOT NULL
ADD "to_path" TEXT NOT NULL
ADD "verified_count" INTEGER NOT NULL DEFAULT 1
ADD "last_ok" REAL

-- users
CREATE TABLE IF NOT EXISTS "users" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "username" TEXT UNIQUE NOT NULL,
  "pass_salt" TEXT NOT NULL,
  "pass_hash" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  "is_admin" INTEGER DEFAULT 0,
  "avatar" TEXT,
  "settings_json" TEXT,
  "must_change_pwd" INTEGER DEFAULT 0,
  "session_min_ts" REAL DEFAULT 0,
  "suspended_at" REAL DEFAULT 0,
  "suspended_by" TEXT,
  "last_login_at" REAL DEFAULT 0
)
ADD "username" TEXT NOT NULL
ADD "pass_salt" TEXT NOT NULL
ADD "pass_hash" TEXT NOT NULL
ADD "created_at" REAL NOT NULL
ADD "is_admin" INTEGER DEFAULT 0
ADD "avatar" TEXT
ADD "settings_json" TEXT
ADD "must_change_pwd" INTEGER DEFAULT 0
ADD "session_min_ts" REAL DEFAULT 0
ADD "suspended_at" REAL DEFAULT 0
ADD "suspended_by" TEXT
ADD "last_login_at" REAL DEFAULT 0

-- chats
CREATE TABLE IF NOT EXISTS "chats" (
  "id" TEXT PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "messages_json" TEXT NOT NULL,
  "updated_at" REAL NOT NULL,
  "archived" INTEGER NOT NULL DEFAULT 0,
  "archived_at" REAL,
  "meta_json" TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
)
CREATE INDEX IF NOT EXISTS "idx_chats_user_archived" ON "chats" ("user_id", "archived", "updated_at" DESC)
CREATE INDEX IF NOT EXISTS "idx_chats_user_updated" ON "chats" ("user_id", "updated_at" DESC)
ADD "id" TEXT
ADD "user_id" INTEGER NOT NULL
ADD "title" TEXT NOT NULL
ADD "messages_json" TEXT NOT NULL
ADD "updated_at" REAL NOT NULL
ADD "archived" INTEGER NOT NULL DEFAULT 0
ADD "archived_at" REAL
ADD "meta_json" TEXT NOT NULL DEFAULT '{}'

-- daily_usage_reports
CREATE TABLE IF NOT EXISTS "daily_usage_reports" (
  "date" TEXT PRIMARY KEY,
  "payload_json" TEXT NOT NULL,
  "created_at" REAL NOT NULL
)
CREATE INDEX IF NOT EXISTS "idx_daily_reports_created" ON "daily_usage_reports" ("created_at" DESC)
ADD "date" TEXT
ADD "payload_json" TEXT NOT NULL
ADD "created_at" REAL NOT NULL

-- editor_action_cache
CREATE TABLE IF NOT EXISTS "editor_action_cache" (
  "scope" TEXT NOT NULL,
  "query_norm" TEXT NOT NULL,
  "auto_id" TEXT NOT NULL DEFAULT '',
  "role" TEXT NOT NULL DEFAULT '',
  "center_x" INTEGER DEFAULT NULL,
  "center_y" INTEGER DEFAULT NULL,
  "hits" INTEGER NOT NULL DEFAULT 1,
  "updated_at" REAL NOT NULL,
  PRIMARY KEY ("scope", "query_norm")
)
CREATE INDEX IF NOT EXISTS "idx_action_cache_age" ON "editor_action_cache" ("updated_at")
ADD "scope" TEXT NOT NULL
ADD "query_norm" TEXT NOT NULL
ADD "auto_id" TEXT NOT NULL DEFAULT ''
ADD "role" TEXT NOT NULL DEFAULT ''
ADD "center_x" INTEGER DEFAULT NULL
ADD "center_y" INTEGER DEFAULT NULL
ADD "hits" INTEGER NOT NULL DEFAULT 1
ADD "updated_at" REAL NOT NULL

-- editor_routines
CREATE TABLE IF NOT EXISTS "editor_routines" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "owner_user_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "cron_expr" TEXT NOT NULL,
  "model" TEXT DEFAULT NULL,
  "system_prompt" TEXT NOT NULL DEFAULT '',
  "task_prompt" TEXT NOT NULL DEFAULT '',
  "mcp_snapshot" TEXT NOT NULL DEFAULT '[]',
  "skills" TEXT NOT NULL DEFAULT '[]',
  "thinking_mode" INTEGER NOT NULL DEFAULT 0,
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL,
  "last_fire_minute" TEXT DEFAULT NULL,
  "runs_keep" INTEGER NOT NULL DEFAULT 0,
  "notify_on" TEXT NOT NULL DEFAULT 'all',
  "notify_keep" INTEGER NOT NULL DEFAULT 0,
  "webhook_enabled" INTEGER NOT NULL DEFAULT 0,
  "webhook_secret" TEXT DEFAULT NULL,
  "webhook_filter" TEXT NOT NULL DEFAULT '{}',
  "trigger_after_id" INTEGER DEFAULT NULL,
  "trigger_after_on" TEXT NOT NULL DEFAULT 'ok',
  "agents_enabled" INTEGER NOT NULL DEFAULT 0,
  "connector_id" INTEGER DEFAULT NULL,
  "webhook_secret_enc" TEXT DEFAULT NULL,
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_editor_routines_enabled" ON "editor_routines" ("enabled") WHERE enabled=1
CREATE INDEX IF NOT EXISTS "idx_editor_routines_owner" ON "editor_routines" ("owner_user_id")
ADD "owner_user_id" INTEGER NOT NULL
ADD "name" TEXT NOT NULL
ADD "cron_expr" TEXT NOT NULL
ADD "model" TEXT DEFAULT NULL
ADD "system_prompt" TEXT NOT NULL DEFAULT ''
ADD "task_prompt" TEXT NOT NULL DEFAULT ''
ADD "mcp_snapshot" TEXT NOT NULL DEFAULT '[]'
ADD "skills" TEXT NOT NULL DEFAULT '[]'
ADD "thinking_mode" INTEGER NOT NULL DEFAULT 0
ADD "enabled" INTEGER NOT NULL DEFAULT 1
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL
ADD "last_fire_minute" TEXT DEFAULT NULL
ADD "runs_keep" INTEGER NOT NULL DEFAULT 0
ADD "notify_on" TEXT NOT NULL DEFAULT 'all'
ADD "notify_keep" INTEGER NOT NULL DEFAULT 0
ADD "webhook_enabled" INTEGER NOT NULL DEFAULT 0
ADD "webhook_secret" TEXT DEFAULT NULL
ADD "webhook_filter" TEXT NOT NULL DEFAULT '{}'
ADD "trigger_after_id" INTEGER DEFAULT NULL
ADD "trigger_after_on" TEXT NOT NULL DEFAULT 'ok'
ADD "agents_enabled" INTEGER NOT NULL DEFAULT 0
ADD "connector_id" INTEGER DEFAULT NULL
ADD "webhook_secret_enc" TEXT DEFAULT NULL

-- editor_routine_runs
CREATE TABLE IF NOT EXISTS "editor_routine_runs" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "routine_id" INTEGER NOT NULL,
  "owner_user_id" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'running',
  "trigger" TEXT NOT NULL DEFAULT 'schedule',
  "started_at" REAL NOT NULL,
  "ended_at" REAL DEFAULT NULL,
  "duration_ms" INTEGER DEFAULT NULL,
  "input_tokens" INTEGER DEFAULT NULL,
  "output_tokens" INTEGER DEFAULT NULL,
  "summary" TEXT DEFAULT NULL,
  "error" TEXT DEFAULT NULL,
  "tool_limit_reached" INTEGER NOT NULL DEFAULT 0,
  "worker_boot_id" TEXT DEFAULT NULL,
  "heartbeat_at" REAL DEFAULT NULL,
  "files" TEXT NOT NULL DEFAULT '[]',
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  FOREIGN KEY ("routine_id") REFERENCES "editor_routines"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_editor_runs_running" ON "editor_routine_runs" ("owner_user_id", "status") WHERE status='running'
CREATE INDEX IF NOT EXISTS "idx_editor_runs_routine" ON "editor_routine_runs" ("routine_id", "started_at" DESC)
ADD "routine_id" INTEGER NOT NULL
ADD "owner_user_id" INTEGER NOT NULL
ADD "status" TEXT NOT NULL DEFAULT 'running'
ADD "trigger" TEXT NOT NULL DEFAULT 'schedule'
ADD "started_at" REAL NOT NULL
ADD "ended_at" REAL DEFAULT NULL
ADD "duration_ms" INTEGER DEFAULT NULL
ADD "input_tokens" INTEGER DEFAULT NULL
ADD "output_tokens" INTEGER DEFAULT NULL
ADD "summary" TEXT DEFAULT NULL
ADD "error" TEXT DEFAULT NULL
ADD "tool_limit_reached" INTEGER NOT NULL DEFAULT 0
ADD "worker_boot_id" TEXT DEFAULT NULL
ADD "heartbeat_at" REAL DEFAULT NULL
ADD "files" TEXT NOT NULL DEFAULT '[]'

-- editor_webhook_deliveries
CREATE TABLE IF NOT EXISTS "editor_webhook_deliveries" (
  "delivery_id" TEXT NOT NULL,
  "routine_id" INTEGER NOT NULL,
  "received_at" REAL NOT NULL,
  PRIMARY KEY ("delivery_id", "routine_id")
)
CREATE INDEX IF NOT EXISTS "idx_editor_webhook_deliveries_received" ON "editor_webhook_deliveries" ("received_at")
ADD "delivery_id" TEXT NOT NULL
ADD "routine_id" INTEGER NOT NULL
ADD "received_at" REAL NOT NULL

-- git_connectors
CREATE TABLE IF NOT EXISTS "git_connectors" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "owner_user_id" INTEGER NOT NULL,
  "provider_type" TEXT NOT NULL,
  "host" TEXT NOT NULL,
  "api_base" TEXT NOT NULL DEFAULT '',
  "label" TEXT NOT NULL DEFAULT '',
  "username" TEXT NOT NULL DEFAULT '',
  "token_enc" TEXT NOT NULL,
  "token_scheme" TEXT NOT NULL DEFAULT 'plain',
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL,
  "last_used" REAL,
  "secret_id" INTEGER DEFAULT NULL,
  "path" TEXT,
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_gitconn_owner_host" ON "git_connectors" ("owner_user_id", "host")
CREATE UNIQUE INDEX IF NOT EXISTS "idx_gitconn_owner_host_path" ON "git_connectors" ("owner_user_id", "host", "path")
ADD "owner_user_id" INTEGER NOT NULL
ADD "provider_type" TEXT NOT NULL
ADD "host" TEXT NOT NULL
ADD "api_base" TEXT NOT NULL DEFAULT ''
ADD "label" TEXT NOT NULL DEFAULT ''
ADD "username" TEXT NOT NULL DEFAULT ''
ADD "token_enc" TEXT NOT NULL
ADD "token_scheme" TEXT NOT NULL DEFAULT 'plain'
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL
ADD "last_used" REAL
ADD "secret_id" INTEGER DEFAULT NULL
ADD "path" TEXT

-- groups
CREATE TABLE IF NOT EXISTS "groups" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT UNIQUE NOT NULL,
  "description" TEXT,
  "created_at" REAL NOT NULL
)
ADD "name" TEXT NOT NULL
ADD "description" TEXT
ADD "created_at" REAL NOT NULL

-- llm_calls
CREATE TABLE IF NOT EXISTS "llm_calls" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "ts" REAL NOT NULL,
  "req_id" TEXT DEFAULT NULL,
  "user_id" INTEGER DEFAULT NULL,
  "chat_id" TEXT DEFAULT NULL,
  "model" TEXT DEFAULT NULL,
  "path" TEXT DEFAULT NULL,
  "status" TEXT NOT NULL DEFAULT 'ok',
  "finish_reason" TEXT DEFAULT NULL,
  "prompt_tokens" INTEGER DEFAULT NULL,
  "completion_tokens" INTEGER DEFAULT NULL,
  "duration_ms" INTEGER DEFAULT NULL,
  "n_messages" INTEGER DEFAULT NULL,
  "n_tool_calls" INTEGER DEFAULT NULL,
  "request_json" TEXT DEFAULT NULL,
  "response_json" TEXT DEFAULT NULL,
  "error" TEXT DEFAULT NULL
)
CREATE INDEX IF NOT EXISTS "idx_llm_calls_status" ON "llm_calls" ("status", "ts" DESC) WHERE status != 'ok'
CREATE INDEX IF NOT EXISTS "idx_llm_calls_user" ON "llm_calls" ("user_id", "ts" DESC)
CREATE INDEX IF NOT EXISTS "idx_llm_calls_ts" ON "llm_calls" ("ts" DESC)
ADD "ts" REAL NOT NULL
ADD "req_id" TEXT DEFAULT NULL
ADD "user_id" INTEGER DEFAULT NULL
ADD "chat_id" TEXT DEFAULT NULL
ADD "model" TEXT DEFAULT NULL
ADD "path" TEXT DEFAULT NULL
ADD "status" TEXT NOT NULL DEFAULT 'ok'
ADD "finish_reason" TEXT DEFAULT NULL
ADD "prompt_tokens" INTEGER DEFAULT NULL
ADD "completion_tokens" INTEGER DEFAULT NULL
ADD "duration_ms" INTEGER DEFAULT NULL
ADD "n_messages" INTEGER DEFAULT NULL
ADD "n_tool_calls" INTEGER DEFAULT NULL
ADD "request_json" TEXT DEFAULT NULL
ADD "response_json" TEXT DEFAULT NULL
ADD "error" TEXT DEFAULT NULL

-- llm_connectors
CREATE TABLE IF NOT EXISTS "llm_connectors" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "owner_user_id" INTEGER,
  "scope" TEXT NOT NULL DEFAULT 'user',
  "provider_type" TEXT NOT NULL,
  "wire" TEXT NOT NULL DEFAULT 'openai',
  "label" TEXT NOT NULL DEFAULT '',
  "base_url" TEXT NOT NULL DEFAULT '',
  "api_key_enc" TEXT NOT NULL DEFAULT '',
  "key_scheme" TEXT NOT NULL DEFAULT 'fernet',
  "default_model" TEXT NOT NULL DEFAULT '',
  "models_json" TEXT NOT NULL DEFAULT '',
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL,
  "last_used" REAL,
  "context_window" INTEGER,
  "max_models" INTEGER,
  "max_concurrency" INTEGER,
  "secret_id" INTEGER DEFAULT NULL,
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_llmconn_scope" ON "llm_connectors" ("scope")
CREATE INDEX IF NOT EXISTS "idx_llmconn_owner" ON "llm_connectors" ("owner_user_id")
ADD "owner_user_id" INTEGER
ADD "scope" TEXT NOT NULL DEFAULT 'user'
ADD "provider_type" TEXT NOT NULL
ADD "wire" TEXT NOT NULL DEFAULT 'openai'
ADD "label" TEXT NOT NULL DEFAULT ''
ADD "base_url" TEXT NOT NULL DEFAULT ''
ADD "api_key_enc" TEXT NOT NULL DEFAULT ''
ADD "key_scheme" TEXT NOT NULL DEFAULT 'fernet'
ADD "default_model" TEXT NOT NULL DEFAULT ''
ADD "models_json" TEXT NOT NULL DEFAULT ''
ADD "enabled" INTEGER NOT NULL DEFAULT 1
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL
ADD "last_used" REAL
ADD "context_window" INTEGER
ADD "max_models" INTEGER
ADD "max_concurrency" INTEGER
ADD "secret_id" INTEGER DEFAULT NULL

-- llm_engine_policies
CREATE TABLE IF NOT EXISTS "llm_engine_policies" (
  "principal_type" TEXT NOT NULL CHECK (principal_type IN ('user', 'group')),
  "principal_id" INTEGER NOT NULL,
  "engine_keys" TEXT,
  "can_manage_models" INTEGER,
  "updated_at" REAL NOT NULL,
  PRIMARY KEY ("principal_type", "principal_id")
)
ADD "principal_type" TEXT NOT NULL CHECK (principal_type IN ('user', 'group'))
ADD "principal_id" INTEGER NOT NULL
ADD "engine_keys" TEXT
ADD "can_manage_models" INTEGER
ADD "updated_at" REAL NOT NULL

-- mcp_shared_servers
CREATE TABLE IF NOT EXISTS "mcp_shared_servers" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT NOT NULL DEFAULT '',
  "type" TEXT NOT NULL DEFAULT 'sse',
  "url" TEXT NOT NULL DEFAULT '',
  "command" TEXT NOT NULL DEFAULT '',
  "auth_mode" TEXT NOT NULL DEFAULT '',
  "auth_user" TEXT NOT NULL DEFAULT '',
  "auth_enc" TEXT NOT NULL DEFAULT '',
  "key_scheme" TEXT NOT NULL DEFAULT 'fernet',
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL,
  "headers_enc" TEXT NOT NULL DEFAULT '',
  "env_enc" TEXT NOT NULL DEFAULT '',
  "extra_scheme" TEXT NOT NULL DEFAULT 'plain',
  "secret_id" INTEGER DEFAULT NULL,
  "secret_error" TEXT NOT NULL DEFAULT ''
)
CREATE INDEX IF NOT EXISTS "idx_mcpshared_enabled" ON "mcp_shared_servers" ("enabled")
ADD "name" TEXT NOT NULL DEFAULT ''
ADD "type" TEXT NOT NULL DEFAULT 'sse'
ADD "url" TEXT NOT NULL DEFAULT ''
ADD "command" TEXT NOT NULL DEFAULT ''
ADD "auth_mode" TEXT NOT NULL DEFAULT ''
ADD "auth_user" TEXT NOT NULL DEFAULT ''
ADD "auth_enc" TEXT NOT NULL DEFAULT ''
ADD "key_scheme" TEXT NOT NULL DEFAULT 'fernet'
ADD "enabled" INTEGER NOT NULL DEFAULT 1
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL
ADD "headers_enc" TEXT NOT NULL DEFAULT ''
ADD "env_enc" TEXT NOT NULL DEFAULT ''
ADD "extra_scheme" TEXT NOT NULL DEFAULT 'plain'
ADD "secret_id" INTEGER DEFAULT NULL
ADD "secret_error" TEXT NOT NULL DEFAULT ''

-- metric_events
CREATE TABLE IF NOT EXISTS "metric_events" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "event_type" TEXT NOT NULL,
  "value" REAL,
  "tags_json" TEXT,
  "created_at" REAL NOT NULL,
  "user_id" INTEGER
)
CREATE INDEX IF NOT EXISTS "idx_metrics_type_date" ON "metric_events" ("event_type", "created_at" DESC)
ADD "event_type" TEXT NOT NULL
ADD "value" REAL
ADD "tags_json" TEXT
ADD "created_at" REAL NOT NULL
ADD "user_id" INTEGER

-- notifications
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "owner_user_id" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT DEFAULT '',
  "ref_type" TEXT DEFAULT '',
  "ref_id" INTEGER,
  "read_at" REAL,
  "created_at" REAL NOT NULL,
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_notif_user_unread" ON "notifications" ("owner_user_id", "read_at", "created_at")
ADD "owner_user_id" INTEGER NOT NULL
ADD "kind" TEXT NOT NULL
ADD "title" TEXT NOT NULL
ADD "body" TEXT DEFAULT ''
ADD "ref_type" TEXT DEFAULT ''
ADD "ref_id" INTEGER
ADD "read_at" REAL
ADD "created_at" REAL NOT NULL

-- prompt_templates
CREATE TABLE IF NOT EXISTS "prompt_templates" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL,
  UNIQUE ("user_id", "name"),
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_prompt_templates_user" ON "prompt_templates" ("user_id")
ADD "user_id" INTEGER NOT NULL
ADD "name" TEXT NOT NULL
ADD "title" TEXT NOT NULL
ADD "content" TEXT NOT NULL
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL

-- revoked_sessions
CREATE TABLE IF NOT EXISTS "revoked_sessions" (
  "sid" TEXT PRIMARY KEY,
  "user_id" INTEGER,
  "revoked_at" REAL NOT NULL,
  "expires_at" REAL DEFAULT 0
)
CREATE INDEX IF NOT EXISTS "idx_revoked_sessions_expires" ON "revoked_sessions" ("expires_at")
ADD "sid" TEXT
ADD "user_id" INTEGER
ADD "revoked_at" REAL NOT NULL
ADD "expires_at" REAL DEFAULT 0

-- runs
CREATE TABLE IF NOT EXISTS "runs" (
  "id" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL DEFAULT 'chat',
  "user_id" INTEGER,
  "chat_id" TEXT NOT NULL DEFAULT '',
  "routine_id" INTEGER DEFAULT NULL,
  "parent_id" TEXT NOT NULL DEFAULT '',
  "project_id" INTEGER DEFAULT NULL,
  "model" TEXT NOT NULL DEFAULT '',
  "engine" TEXT NOT NULL DEFAULT '',
  "started_at" REAL NOT NULL,
  "ended_at" REAL DEFAULT NULL,
  "status" TEXT NOT NULL DEFAULT 'running',
  "error_kind" TEXT NOT NULL DEFAULT '',
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
  "cache_creation_tokens" INTEGER NOT NULL DEFAULT 0,
  "thinking_tokens" INTEGER NOT NULL DEFAULT 0,
  "llm_calls" INTEGER NOT NULL DEFAULT 0,
  "prefill_ms" INTEGER NOT NULL DEFAULT 0,
  "decode_ms" INTEGER NOT NULL DEFAULT 0,
  "wait_ms" INTEGER NOT NULL DEFAULT 0,
  "tool_calls" INTEGER NOT NULL DEFAULT 0,
  "tool_errors" INTEGER NOT NULL DEFAULT 0,
  "tool_families" TEXT NOT NULL DEFAULT '{}',
  "files_changed" INTEGER NOT NULL DEFAULT 0,
  "sandbox_cpu_peak" REAL DEFAULT NULL,
  "sandbox_mem_peak_mb" REAL DEFAULT NULL,
  "tool_tokens" INTEGER NOT NULL DEFAULT 0
)
CREATE INDEX IF NOT EXISTS "idx_runs_started" ON "runs" ("started_at" DESC)
CREATE INDEX IF NOT EXISTS "idx_runs_user" ON "runs" ("user_id", "started_at" DESC)
CREATE INDEX IF NOT EXISTS "idx_runs_chat" ON "runs" ("chat_id", "started_at")
CREATE INDEX IF NOT EXISTS "idx_runs_parent" ON "runs" ("parent_id")
CREATE INDEX IF NOT EXISTS "idx_runs_running" ON "runs" ("status", "started_at") WHERE status = 'running'
ADD "id" TEXT
ADD "kind" TEXT NOT NULL DEFAULT 'chat'
ADD "user_id" INTEGER
ADD "chat_id" TEXT NOT NULL DEFAULT ''
ADD "routine_id" INTEGER DEFAULT NULL
ADD "parent_id" TEXT NOT NULL DEFAULT ''
ADD "project_id" INTEGER DEFAULT NULL
ADD "model" TEXT NOT NULL DEFAULT ''
ADD "engine" TEXT NOT NULL DEFAULT ''
ADD "started_at" REAL NOT NULL
ADD "ended_at" REAL DEFAULT NULL
ADD "status" TEXT NOT NULL DEFAULT 'running'
ADD "error_kind" TEXT NOT NULL DEFAULT ''
ADD "input_tokens" INTEGER NOT NULL DEFAULT 0
ADD "output_tokens" INTEGER NOT NULL DEFAULT 0
ADD "cache_read_tokens" INTEGER NOT NULL DEFAULT 0
ADD "cache_creation_tokens" INTEGER NOT NULL DEFAULT 0
ADD "thinking_tokens" INTEGER NOT NULL DEFAULT 0
ADD "llm_calls" INTEGER NOT NULL DEFAULT 0
ADD "prefill_ms" INTEGER NOT NULL DEFAULT 0
ADD "decode_ms" INTEGER NOT NULL DEFAULT 0
ADD "wait_ms" INTEGER NOT NULL DEFAULT 0
ADD "tool_calls" INTEGER NOT NULL DEFAULT 0
ADD "tool_errors" INTEGER NOT NULL DEFAULT 0
ADD "tool_families" TEXT NOT NULL DEFAULT '{}'
ADD "files_changed" INTEGER NOT NULL DEFAULT 0
ADD "sandbox_cpu_peak" REAL DEFAULT NULL
ADD "sandbox_mem_peak_mb" REAL DEFAULT NULL
ADD "tool_tokens" INTEGER NOT NULL DEFAULT 0

-- sandbox_placements
CREATE TABLE IF NOT EXISTS "sandbox_placements" (
  "user_id" INTEGER PRIMARY KEY,
  "host_id" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL
)
CREATE INDEX IF NOT EXISTS "idx_sandbox_placements_host" ON "sandbox_placements" ("host_id")
ADD "user_id" INTEGER
ADD "host_id" TEXT NOT NULL
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL

-- saved_prompts
CREATE TABLE IF NOT EXISTS "saved_prompts" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
)
ADD "user_id" INTEGER NOT NULL
ADD "title" TEXT NOT NULL
ADD "content" TEXT NOT NULL
ADD "created_at" REAL NOT NULL

-- session_messages
CREATE TABLE IF NOT EXISTS "session_messages" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "app" TEXT NOT NULL,
  "session_id" TEXT NOT NULL,
  "scope_key" TEXT NOT NULL DEFAULT '',
  "role" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "ts" REAL NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_sm_ts" ON "session_messages" ("ts")
CREATE INDEX IF NOT EXISTS "idx_sm_session" ON "session_messages" ("user_id", "app", "session_id")
CREATE INDEX IF NOT EXISTS "idx_sm_user" ON "session_messages" ("user_id", "ts" DESC)
ADD "user_id" INTEGER NOT NULL
ADD "app" TEXT NOT NULL
ADD "session_id" TEXT NOT NULL
ADD "scope_key" TEXT NOT NULL DEFAULT ''
ADD "role" TEXT NOT NULL
ADD "content" TEXT NOT NULL
ADD "ts" REAL NOT NULL

-- shared_prompts
CREATE TABLE IF NOT EXISTS "shared_prompts" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "from_user_id" INTEGER NOT NULL,
  "to_user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  FOREIGN KEY ("to_user_id") REFERENCES "users"("id"),
  FOREIGN KEY ("from_user_id") REFERENCES "users"("id")
)
ADD "from_user_id" INTEGER NOT NULL
ADD "to_user_id" INTEGER NOT NULL
ADD "title" TEXT NOT NULL
ADD "content" TEXT NOT NULL
ADD "created_at" REAL NOT NULL

-- terminal_sessions
CREATE TABLE IF NOT EXISTS "terminal_sessions" (
  "id" TEXT PRIMARY KEY,
  "uid" INTEGER NOT NULL,
  "tid" INTEGER,
  "name" TEXT NOT NULL DEFAULT 'Terminal',
  "created_at" INTEGER NOT NULL,
  "last_connected_at" INTEGER NOT NULL
)
CREATE INDEX IF NOT EXISTS "idx_term_sessions_uid" ON "terminal_sessions" ("uid", "tid")
ADD "id" TEXT
ADD "uid" INTEGER NOT NULL
ADD "tid" INTEGER
ADD "name" TEXT NOT NULL DEFAULT 'Terminal'
ADD "created_at" INTEGER NOT NULL
ADD "last_connected_at" INTEGER NOT NULL

-- tool_call_metrics
CREATE TABLE IF NOT EXISTS "tool_call_metrics" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "run_id" TEXT NOT NULL,
  "user_id" INTEGER NOT NULL,
  "pipeline_id" INTEGER DEFAULT NULL,
  "node_id" TEXT DEFAULT NULL,
  "member_id" TEXT DEFAULT NULL,
  "tool_name" TEXT NOT NULL,
  "server_name" TEXT DEFAULT NULL,
  "status" TEXT NOT NULL DEFAULT 'success',
  "duration_ms" INTEGER NOT NULL DEFAULT 0,
  "error_short" TEXT DEFAULT NULL,
  "ts" REAL NOT NULL,
  "call_id" TEXT DEFAULT NULL,
  "started_at" REAL DEFAULT NULL,
  "category" TEXT DEFAULT NULL,
  "exit_code" INTEGER DEFAULT NULL,
  "args_bytes" INTEGER DEFAULT NULL,
  "result_bytes" INTEGER DEFAULT NULL
)
CREATE INDEX IF NOT EXISTS "idx_tcm_ts" ON "tool_call_metrics" ("ts")
CREATE INDEX IF NOT EXISTS "idx_tcm_status" ON "tool_call_metrics" ("status", "ts" DESC) WHERE status != 'success'
CREATE INDEX IF NOT EXISTS "idx_tcm_tool" ON "tool_call_metrics" ("tool_name", "ts" DESC)
CREATE INDEX IF NOT EXISTS "idx_tcm_user" ON "tool_call_metrics" ("user_id", "ts" DESC)
CREATE INDEX IF NOT EXISTS "idx_tcm_run" ON "tool_call_metrics" ("run_id", "ts")
ADD "run_id" TEXT NOT NULL
ADD "user_id" INTEGER NOT NULL
ADD "pipeline_id" INTEGER DEFAULT NULL
ADD "node_id" TEXT DEFAULT NULL
ADD "member_id" TEXT DEFAULT NULL
ADD "tool_name" TEXT NOT NULL
ADD "server_name" TEXT DEFAULT NULL
ADD "status" TEXT NOT NULL DEFAULT 'success'
ADD "duration_ms" INTEGER NOT NULL DEFAULT 0
ADD "error_short" TEXT DEFAULT NULL
ADD "ts" REAL NOT NULL
ADD "call_id" TEXT DEFAULT NULL
ADD "started_at" REAL DEFAULT NULL
ADD "category" TEXT DEFAULT NULL
ADD "exit_code" INTEGER DEFAULT NULL
ADD "args_bytes" INTEGER DEFAULT NULL
ADD "result_bytes" INTEGER DEFAULT NULL

-- tool_tokens
CREATE TABLE IF NOT EXISTS "tool_tokens" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL DEFAULT '',
  "token_hash" TEXT UNIQUE NOT NULL,
  "hint" TEXT NOT NULL DEFAULT '',
  "families" TEXT NOT NULL DEFAULT '',
  "created_at" REAL NOT NULL,
  "expires_at" REAL,
  "last_used_at" REAL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_tool_tokens_user" ON "tool_tokens" ("user_id", "kind")
ADD "user_id" INTEGER NOT NULL
ADD "kind" TEXT NOT NULL
ADD "name" TEXT NOT NULL DEFAULT ''
ADD "token_hash" TEXT NOT NULL
ADD "hint" TEXT NOT NULL DEFAULT ''
ADD "families" TEXT NOT NULL DEFAULT ''
ADD "created_at" REAL NOT NULL
ADD "expires_at" REAL
ADD "last_used_at" REAL

-- oauth_clients
CREATE TABLE IF NOT EXISTS "oauth_clients" (
  "client_id" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL DEFAULT 'dcr',
  "name" TEXT NOT NULL DEFAULT '',
  "secret_hash" TEXT NOT NULL DEFAULT '',
  "auth_method" TEXT NOT NULL DEFAULT 'none',
  "redirect_uris" TEXT NOT NULL DEFAULT '[]',
  "metadata" TEXT NOT NULL DEFAULT '{}',
  "created_at" REAL NOT NULL,
  "fetched_at" REAL,
  "last_used_at" REAL
)
ADD "client_id" TEXT
ADD "kind" TEXT NOT NULL DEFAULT 'dcr'
ADD "name" TEXT NOT NULL DEFAULT ''
ADD "secret_hash" TEXT NOT NULL DEFAULT ''
ADD "auth_method" TEXT NOT NULL DEFAULT 'none'
ADD "redirect_uris" TEXT NOT NULL DEFAULT '[]'
ADD "metadata" TEXT NOT NULL DEFAULT '{}'
ADD "created_at" REAL NOT NULL
ADD "fetched_at" REAL
ADD "last_used_at" REAL

-- oauth_codes
CREATE TABLE IF NOT EXISTS "oauth_codes" (
  "code_hash" TEXT PRIMARY KEY,
  "client_id" TEXT NOT NULL,
  "user_id" INTEGER NOT NULL,
  "grant_id" TEXT NOT NULL,
  "redirect_uri" TEXT NOT NULL DEFAULT '',
  "code_challenge" TEXT NOT NULL DEFAULT '',
  "resource" TEXT NOT NULL DEFAULT '',
  "families" TEXT NOT NULL DEFAULT '',
  "created_at" REAL NOT NULL,
  "expires_at" REAL NOT NULL,
  "used_at" REAL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_oauth_codes_expires" ON "oauth_codes" ("expires_at")
ADD "code_hash" TEXT
ADD "client_id" TEXT NOT NULL
ADD "user_id" INTEGER NOT NULL
ADD "grant_id" TEXT NOT NULL
ADD "redirect_uri" TEXT NOT NULL DEFAULT ''
ADD "code_challenge" TEXT NOT NULL DEFAULT ''
ADD "resource" TEXT NOT NULL DEFAULT ''
ADD "families" TEXT NOT NULL DEFAULT ''
ADD "created_at" REAL NOT NULL
ADD "expires_at" REAL NOT NULL
ADD "used_at" REAL

-- oauth_tokens
CREATE TABLE IF NOT EXISTS "oauth_tokens" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "grant_id" TEXT NOT NULL,
  "user_id" INTEGER NOT NULL,
  "client_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "token_hash" TEXT UNIQUE NOT NULL,
  "families" TEXT NOT NULL DEFAULT '',
  "resource" TEXT NOT NULL DEFAULT '',
  "created_at" REAL NOT NULL,
  "expires_at" REAL NOT NULL,
  "used_at" REAL,
  "revoked_at" REAL,
  "last_used_at" REAL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  FOREIGN KEY ("client_id") REFERENCES "oauth_clients"("client_id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_oauth_tokens_grant" ON "oauth_tokens" ("grant_id")
CREATE INDEX IF NOT EXISTS "idx_oauth_tokens_user" ON "oauth_tokens" ("user_id", "kind")
ADD "grant_id" TEXT NOT NULL
ADD "user_id" INTEGER NOT NULL
ADD "client_id" TEXT NOT NULL
ADD "kind" TEXT NOT NULL
ADD "token_hash" TEXT NOT NULL
ADD "families" TEXT NOT NULL DEFAULT ''
ADD "resource" TEXT NOT NULL DEFAULT ''
ADD "created_at" REAL NOT NULL
ADD "expires_at" REAL NOT NULL
ADD "used_at" REAL
ADD "revoked_at" REAL
ADD "last_used_at" REAL

-- usage_events
CREATE TABLE IF NOT EXISTS "usage_events" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "ts" REAL NOT NULL,
  "user_id" INTEGER,
  "source" TEXT NOT NULL DEFAULT 'unknown',
  "origin_id" TEXT NOT NULL DEFAULT '',
  "parent_id" TEXT NOT NULL DEFAULT '',
  "model" TEXT NOT NULL DEFAULT '',
  "connector" TEXT NOT NULL DEFAULT '',
  "path" TEXT NOT NULL DEFAULT '',
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "submitted_tokens" INTEGER NOT NULL DEFAULT 0,
  "cache_read_tokens" INTEGER NOT NULL DEFAULT 0,
  "cache_creation_tokens" INTEGER NOT NULL DEFAULT 0,
  "duration_ms" INTEGER NOT NULL DEFAULT 0,
  "iterations" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'ok',
  "error_kind" TEXT NOT NULL DEFAULT '',
  "thinking_tokens" INTEGER NOT NULL DEFAULT 0,
  "run_id" TEXT NOT NULL DEFAULT '',
  "tool_tokens" INTEGER NOT NULL DEFAULT 0,
  "cache_reported_calls" INTEGER NOT NULL DEFAULT 0,
  "cache_hit_calls" INTEGER NOT NULL DEFAULT 0
)
CREATE INDEX IF NOT EXISTS "idx_usage_status_ts" ON "usage_events" ("status", "ts" DESC) WHERE status != 'ok'
CREATE INDEX IF NOT EXISTS "idx_usage_model_ts" ON "usage_events" ("model", "ts" DESC)
CREATE INDEX IF NOT EXISTS "idx_usage_source_ts" ON "usage_events" ("source", "ts" DESC)
CREATE INDEX IF NOT EXISTS "idx_usage_user_ts" ON "usage_events" ("user_id", "ts" DESC)
CREATE INDEX IF NOT EXISTS "idx_usage_ts" ON "usage_events" ("ts" DESC)
CREATE INDEX IF NOT EXISTS "idx_usage_run" ON "usage_events" ("run_id")
ADD "ts" REAL NOT NULL
ADD "user_id" INTEGER
ADD "source" TEXT NOT NULL DEFAULT 'unknown'
ADD "origin_id" TEXT NOT NULL DEFAULT ''
ADD "parent_id" TEXT NOT NULL DEFAULT ''
ADD "model" TEXT NOT NULL DEFAULT ''
ADD "connector" TEXT NOT NULL DEFAULT ''
ADD "path" TEXT NOT NULL DEFAULT ''
ADD "input_tokens" INTEGER NOT NULL DEFAULT 0
ADD "output_tokens" INTEGER NOT NULL DEFAULT 0
ADD "submitted_tokens" INTEGER NOT NULL DEFAULT 0
ADD "cache_read_tokens" INTEGER NOT NULL DEFAULT 0
ADD "cache_creation_tokens" INTEGER NOT NULL DEFAULT 0
ADD "duration_ms" INTEGER NOT NULL DEFAULT 0
ADD "iterations" INTEGER NOT NULL DEFAULT 0
ADD "status" TEXT NOT NULL DEFAULT 'ok'
ADD "error_kind" TEXT NOT NULL DEFAULT ''
ADD "thinking_tokens" INTEGER NOT NULL DEFAULT 0
ADD "run_id" TEXT NOT NULL DEFAULT ''
ADD "tool_tokens" INTEGER NOT NULL DEFAULT 0
ADD "cache_reported_calls" INTEGER NOT NULL DEFAULT 0
ADD "cache_hit_calls" INTEGER NOT NULL DEFAULT 0

-- user_groups
CREATE TABLE IF NOT EXISTS "user_groups" (
  "user_id" INTEGER NOT NULL,
  "group_id" INTEGER NOT NULL,
  PRIMARY KEY ("user_id", "group_id"),
  FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_user_groups_group" ON "user_groups" ("group_id")
CREATE INDEX IF NOT EXISTS "idx_user_groups_user" ON "user_groups" ("user_id")
ADD "user_id" INTEGER NOT NULL
ADD "group_id" INTEGER NOT NULL

-- generated_images
CREATE TABLE IF NOT EXISTS "generated_images" (
  "id" TEXT PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "chat_id" TEXT,
  "prompt" TEXT NOT NULL DEFAULT '',
  "params_json" TEXT NOT NULL DEFAULT '{}',
  "model" TEXT NOT NULL DEFAULT '',
  "mime" TEXT NOT NULL,
  "width" INTEGER NOT NULL,
  "height" INTEGER NOT NULL,
  "bytes" INTEGER NOT NULL,
  "rel_path" TEXT NOT NULL,
  "thumb_rel_path" TEXT NOT NULL DEFAULT '',
  "steps" INTEGER NOT NULL DEFAULT 0,
  "megapixels" REAL NOT NULL DEFAULT 0,
  "duration_s" REAL DEFAULT NULL,
  "created_at" REAL NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_generated_images_user" ON "generated_images" ("user_id", "created_at")
CREATE INDEX IF NOT EXISTS "idx_generated_images_chat" ON "generated_images" ("user_id", "chat_id")
CREATE INDEX IF NOT EXISTS "idx_generated_images_model" ON "generated_images" ("model", "created_at")
ADD "id" TEXT
ADD "user_id" INTEGER NOT NULL
ADD "chat_id" TEXT
ADD "prompt" TEXT NOT NULL DEFAULT ''
ADD "params_json" TEXT NOT NULL DEFAULT '{}'
ADD "model" TEXT NOT NULL DEFAULT ''
ADD "mime" TEXT NOT NULL
ADD "width" INTEGER NOT NULL
ADD "height" INTEGER NOT NULL
ADD "bytes" INTEGER NOT NULL
ADD "rel_path" TEXT NOT NULL
ADD "thumb_rel_path" TEXT NOT NULL DEFAULT ''
ADD "steps" INTEGER NOT NULL DEFAULT 0
ADD "megapixels" REAL NOT NULL DEFAULT 0
ADD "duration_s" REAL DEFAULT NULL
ADD "created_at" REAL NOT NULL

-- shell_jobs
CREATE TABLE IF NOT EXISTS "shell_jobs" (
  "id" TEXT PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "chat_id" TEXT NOT NULL,
  "call_id" TEXT NOT NULL DEFAULT '',
  "label" TEXT NOT NULL DEFAULT '',
  "command" TEXT NOT NULL DEFAULT '',
  "cwd" TEXT NOT NULL DEFAULT '',
  "state" TEXT NOT NULL DEFAULT 'starting',
  "wake_on_json" TEXT NOT NULL DEFAULT '[]',
  "resume_note" TEXT NOT NULL DEFAULT '',
  "wake" INTEGER NOT NULL DEFAULT 1,
  "depth" INTEGER NOT NULL DEFAULT 0,
  "turn_json" TEXT NOT NULL DEFAULT '{}',
  "host" TEXT NOT NULL DEFAULT '',
  "pid" INTEGER DEFAULT NULL,
  "exit_code" INTEGER DEFAULT NULL,
  "exit_signal" TEXT DEFAULT NULL,
  "kill_by" TEXT NOT NULL DEFAULT '',
  "last_seq" INTEGER NOT NULL DEFAULT 0,
  "last_line" TEXT NOT NULL DEFAULT '',
  "created_at" REAL NOT NULL,
  "started_at" REAL DEFAULT NULL,
  "ended_at" REAL DEFAULT NULL,
  "inline_result" INTEGER NOT NULL DEFAULT 0,
  "kind" TEXT NOT NULL DEFAULT 'shell',
  "detail_json" TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_shell_jobs_user" ON "shell_jobs" ("user_id", "state")
CREATE INDEX IF NOT EXISTS "idx_shell_jobs_chat" ON "shell_jobs" ("user_id", "chat_id")
ADD "id" TEXT
ADD "user_id" INTEGER NOT NULL
ADD "chat_id" TEXT NOT NULL
ADD "call_id" TEXT NOT NULL DEFAULT ''
ADD "label" TEXT NOT NULL DEFAULT ''
ADD "command" TEXT NOT NULL DEFAULT ''
ADD "cwd" TEXT NOT NULL DEFAULT ''
ADD "state" TEXT NOT NULL DEFAULT 'starting'
ADD "wake_on_json" TEXT NOT NULL DEFAULT '[]'
ADD "resume_note" TEXT NOT NULL DEFAULT ''
ADD "wake" INTEGER NOT NULL DEFAULT 1
ADD "depth" INTEGER NOT NULL DEFAULT 0
ADD "turn_json" TEXT NOT NULL DEFAULT '{}'
ADD "host" TEXT NOT NULL DEFAULT ''
ADD "pid" INTEGER DEFAULT NULL
ADD "exit_code" INTEGER DEFAULT NULL
ADD "exit_signal" TEXT DEFAULT NULL
ADD "kill_by" TEXT NOT NULL DEFAULT ''
ADD "last_seq" INTEGER NOT NULL DEFAULT 0
ADD "last_line" TEXT NOT NULL DEFAULT ''
ADD "created_at" REAL NOT NULL
ADD "started_at" REAL DEFAULT NULL
ADD "ended_at" REAL DEFAULT NULL
ADD "inline_result" INTEGER NOT NULL DEFAULT 0
ADD "kind" TEXT NOT NULL DEFAULT 'shell'
ADD "detail_json" TEXT NOT NULL DEFAULT '{}'

-- shell_job_events
CREATE TABLE IF NOT EXISTS "shell_job_events" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "job_id" TEXT NOT NULL,
  "user_id" INTEGER NOT NULL,
  "chat_id" TEXT NOT NULL,
  "seq" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "payload_json" TEXT NOT NULL DEFAULT '{}',
  "created_at" REAL NOT NULL,
  "delivered_at" REAL DEFAULT NULL,
  "delivered_in" TEXT NOT NULL DEFAULT '',
  UNIQUE ("job_id", "seq"),
  FOREIGN KEY ("job_id") REFERENCES "shell_jobs"("id") ON DELETE CASCADE,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_shell_job_events_pending" ON "shell_job_events" ("user_id", "chat_id", "delivered_at")
ADD "job_id" TEXT NOT NULL
ADD "user_id" INTEGER NOT NULL
ADD "chat_id" TEXT NOT NULL
ADD "seq" INTEGER NOT NULL
ADD "kind" TEXT NOT NULL
ADD "payload_json" TEXT NOT NULL DEFAULT '{}'
ADD "created_at" REAL NOT NULL
ADD "delivered_at" REAL DEFAULT NULL
ADD "delivered_in" TEXT NOT NULL DEFAULT ''

-- rag_collections
CREATE TABLE IF NOT EXISTS "rag_collections" (
  "id" TEXT PRIMARY KEY,
  "owner_user_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "visibility" TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'groups', 'all')),
  "allow_source_open" INTEGER NOT NULL DEFAULT 0,
  "embed_model" TEXT NOT NULL DEFAULT '',
  "embed_dim" INTEGER NOT NULL DEFAULT 0,
  "chunk_json" TEXT NOT NULL DEFAULT '{}',
  "status" TEXT NOT NULL DEFAULT 'ready',
  "doc_count" INTEGER NOT NULL DEFAULT 0,
  "chunk_count" INTEGER NOT NULL DEFAULT 0,
  "bytes" INTEGER NOT NULL DEFAULT 0,
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL,
  "meta_json" TEXT NOT NULL DEFAULT '{}',
  UNIQUE ("owner_user_id", "name"),
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_rag_collections_visibility" ON "rag_collections" ("visibility")
ADD "id" TEXT
ADD "owner_user_id" INTEGER NOT NULL
ADD "name" TEXT NOT NULL
ADD "description" TEXT NOT NULL DEFAULT ''
ADD "visibility" TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'groups', 'all'))
ADD "allow_source_open" INTEGER NOT NULL DEFAULT 0
ADD "embed_model" TEXT NOT NULL DEFAULT ''
ADD "embed_dim" INTEGER NOT NULL DEFAULT 0
ADD "chunk_json" TEXT NOT NULL DEFAULT '{}'
ADD "status" TEXT NOT NULL DEFAULT 'ready'
ADD "doc_count" INTEGER NOT NULL DEFAULT 0
ADD "chunk_count" INTEGER NOT NULL DEFAULT 0
ADD "bytes" INTEGER NOT NULL DEFAULT 0
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL
ADD "meta_json" TEXT NOT NULL DEFAULT '{}'

-- rag_grants
CREATE TABLE IF NOT EXISTS "rag_grants" (
  "collection_id" TEXT NOT NULL,
  "principal_type" TEXT NOT NULL CHECK (principal_type IN ('user', 'group')),
  "principal_id" INTEGER NOT NULL,
  "created_at" REAL NOT NULL,
  PRIMARY KEY ("collection_id", "principal_type", "principal_id"),
  FOREIGN KEY ("collection_id") REFERENCES "rag_collections"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_rag_grants_principal" ON "rag_grants" ("principal_type", "principal_id")
ADD "collection_id" TEXT NOT NULL
ADD "principal_type" TEXT NOT NULL CHECK (principal_type IN ('user', 'group'))
ADD "principal_id" INTEGER NOT NULL
ADD "created_at" REAL NOT NULL

-- rag_documents
CREATE TABLE IF NOT EXISTS "rag_documents" (
  "id" TEXT PRIMARY KEY,
  "collection_id" TEXT NOT NULL,
  "rel_path" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "ext" TEXT NOT NULL,
  "bytes" INTEGER NOT NULL DEFAULT 0,
  "sha256" TEXT NOT NULL DEFAULT '',
  "pages" INTEGER DEFAULT NULL,
  "chunk_count" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "error_code" TEXT DEFAULT NULL,
  "error_message" TEXT DEFAULT NULL,
  "chunk_params_hash" TEXT NOT NULL DEFAULT '',
  "added_by" INTEGER DEFAULT NULL,
  "created_at" REAL NOT NULL,
  "indexed_at" REAL DEFAULT NULL,
  UNIQUE ("collection_id", "rel_path"),
  FOREIGN KEY ("collection_id") REFERENCES "rag_collections"("id") ON DELETE CASCADE,
  FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE SET NULL
)
CREATE INDEX IF NOT EXISTS "idx_rag_documents_status" ON "rag_documents" ("collection_id", "status")
CREATE INDEX IF NOT EXISTS "idx_rag_documents_sha256" ON "rag_documents" ("collection_id", "sha256")
CREATE INDEX IF NOT EXISTS "idx_rag_documents_added_by" ON "rag_documents" ("added_by")
ADD "id" TEXT
ADD "collection_id" TEXT NOT NULL
ADD "rel_path" TEXT NOT NULL
ADD "name" TEXT NOT NULL
ADD "ext" TEXT NOT NULL
ADD "bytes" INTEGER NOT NULL DEFAULT 0
ADD "sha256" TEXT NOT NULL DEFAULT ''
ADD "pages" INTEGER DEFAULT NULL
ADD "chunk_count" INTEGER NOT NULL DEFAULT 0
ADD "status" TEXT NOT NULL DEFAULT 'pending'
ADD "error_code" TEXT DEFAULT NULL
ADD "error_message" TEXT DEFAULT NULL
ADD "chunk_params_hash" TEXT NOT NULL DEFAULT ''
ADD "added_by" INTEGER DEFAULT NULL
ADD "created_at" REAL NOT NULL
ADD "indexed_at" REAL DEFAULT NULL

-- rag_jobs
CREATE TABLE IF NOT EXISTS "rag_jobs" (
  "id" TEXT PRIMARY KEY,
  "collection_id" TEXT NOT NULL,
  "owner_user_id" INTEGER NOT NULL,
  "kind" TEXT NOT NULL CHECK (kind IN ('ingest', 'reindex', 'migrate', 'purge')),
  "status" TEXT NOT NULL DEFAULT 'queued',
  "total" INTEGER NOT NULL DEFAULT 0,
  "done" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "params_json" TEXT NOT NULL DEFAULT '{}',
  "heartbeat_at" REAL DEFAULT NULL,
  "worker_boot_id" TEXT DEFAULT NULL,
  "error" TEXT DEFAULT NULL,
  "created_at" REAL NOT NULL,
  "finished_at" REAL DEFAULT NULL,
  FOREIGN KEY ("collection_id") REFERENCES "rag_collections"("id") ON DELETE CASCADE,
  FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_rag_jobs_status" ON "rag_jobs" ("status", "created_at")
CREATE INDEX IF NOT EXISTS "idx_rag_jobs_owner" ON "rag_jobs" ("owner_user_id", "status")
CREATE INDEX IF NOT EXISTS "idx_rag_jobs_collection" ON "rag_jobs" ("collection_id", "status")
ADD "id" TEXT
ADD "collection_id" TEXT NOT NULL
ADD "owner_user_id" INTEGER NOT NULL
ADD "kind" TEXT NOT NULL CHECK (kind IN ('ingest', 'reindex', 'migrate', 'purge'))
ADD "status" TEXT NOT NULL DEFAULT 'queued'
ADD "total" INTEGER NOT NULL DEFAULT 0
ADD "done" INTEGER NOT NULL DEFAULT 0
ADD "failed" INTEGER NOT NULL DEFAULT 0
ADD "params_json" TEXT NOT NULL DEFAULT '{}'
ADD "heartbeat_at" REAL DEFAULT NULL
ADD "worker_boot_id" TEXT DEFAULT NULL
ADD "error" TEXT DEFAULT NULL
ADD "created_at" REAL NOT NULL
ADD "finished_at" REAL DEFAULT NULL

-- rag_hidden
CREATE TABLE IF NOT EXISTS "rag_hidden" (
  "user_id" INTEGER NOT NULL,
  "collection_id" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  PRIMARY KEY ("user_id", "collection_id"),
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  FOREIGN KEY ("collection_id") REFERENCES "rag_collections"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_rag_hidden_collection" ON "rag_hidden" ("collection_id")
ADD "user_id" INTEGER NOT NULL
ADD "collection_id" TEXT NOT NULL
ADD "created_at" REAL NOT NULL

-- vault_secrets
CREATE TABLE IF NOT EXISTS "vault_secrets" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER DEFAULT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "scope_json" TEXT NOT NULL DEFAULT '{}',
  "username" TEXT DEFAULT NULL,
  "secret_enc" TEXT NOT NULL,
  "kid" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "state" TEXT NOT NULL DEFAULT 'active',
  "policy_json" TEXT NOT NULL DEFAULT '{}',
  "meta_json" TEXT NOT NULL DEFAULT '{}',
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL,
  "rotated_at" REAL DEFAULT NULL,
  "last_used_at" REAL DEFAULT NULL,
  "use_count" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE UNIQUE INDEX IF NOT EXISTS "idx_vault_secrets_owner_name" ON "vault_secrets" ((COALESCE(user_id, 0)), "name")
ADD "user_id" INTEGER DEFAULT NULL
ADD "kind" TEXT NOT NULL
ADD "name" TEXT NOT NULL
ADD "scope_json" TEXT NOT NULL DEFAULT '{}'
ADD "username" TEXT DEFAULT NULL
ADD "secret_enc" TEXT NOT NULL
ADD "kid" TEXT NOT NULL
ADD "version" INTEGER NOT NULL DEFAULT 1
ADD "state" TEXT NOT NULL DEFAULT 'active'
ADD "policy_json" TEXT NOT NULL DEFAULT '{}'
ADD "meta_json" TEXT NOT NULL DEFAULT '{}'
ADD "created_at" REAL NOT NULL
ADD "updated_at" REAL NOT NULL
ADD "rotated_at" REAL DEFAULT NULL
ADD "last_used_at" REAL DEFAULT NULL
ADD "use_count" INTEGER NOT NULL DEFAULT 0

-- user_identities
CREATE TABLE IF NOT EXISTS "user_identities" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "provider_id" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "issuer" TEXT NOT NULL DEFAULT '',
  "ext_username" TEXT DEFAULT NULL,
  "linked_by" TEXT NOT NULL DEFAULT '',
  "linked_at" REAL NOT NULL,
  "checked_at" REAL DEFAULT 0,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE UNIQUE INDEX IF NOT EXISTS "idx_user_identities_subject" ON "user_identities" ("provider_id", "subject")
CREATE UNIQUE INDEX IF NOT EXISTS "idx_user_identities_user" ON "user_identities" ("user_id")
ADD "user_id" INTEGER NOT NULL
ADD "provider_id" TEXT NOT NULL
ADD "subject" TEXT NOT NULL
ADD "issuer" TEXT NOT NULL DEFAULT ''
ADD "ext_username" TEXT DEFAULT NULL
ADD "linked_by" TEXT NOT NULL DEFAULT ''
ADD "linked_at" REAL NOT NULL
ADD "checked_at" REAL DEFAULT 0

-- auth_provider_state
CREATE TABLE IF NOT EXISTS "auth_provider_state" (
  "provider_id" TEXT PRIMARY KEY,
  "tested_hash" TEXT DEFAULT NULL
)
ADD "provider_id" TEXT
ADD "tested_hash" TEXT DEFAULT NULL

-- auth_prelinks
CREATE TABLE IF NOT EXISTS "auth_prelinks" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "provider_id" TEXT NOT NULL,
  "expected" TEXT NOT NULL,
  "waiver" INTEGER NOT NULL DEFAULT 0,
  "created_by" INTEGER NOT NULL DEFAULT 0,
  "created_at" REAL NOT NULL,
  "expires_at" REAL NOT NULL,
  "issuer" TEXT NOT NULL DEFAULT '',
  "admin_confirmed" INTEGER NOT NULL DEFAULT 0,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE UNIQUE INDEX IF NOT EXISTS "idx_auth_prelinks_user" ON "auth_prelinks" ("user_id")
CREATE UNIQUE INDEX IF NOT EXISTS "idx_auth_prelinks_expected" ON "auth_prelinks" ("provider_id", "expected")
ADD "user_id" INTEGER NOT NULL
ADD "provider_id" TEXT NOT NULL
ADD "expected" TEXT NOT NULL
ADD "waiver" INTEGER NOT NULL DEFAULT 0
ADD "created_by" INTEGER NOT NULL DEFAULT 0
ADD "created_at" REAL NOT NULL
ADD "expires_at" REAL NOT NULL
ADD "issuer" TEXT NOT NULL DEFAULT ''
ADD "admin_confirmed" INTEGER NOT NULL DEFAULT 0
ADD "attempts" INTEGER NOT NULL DEFAULT 0

-- auth_flows
CREATE TABLE IF NOT EXISTS "auth_flows" (
  "state_hash" TEXT PRIMARY KEY,
  "provider_id" TEXT NOT NULL,
  "browser_hash" TEXT NOT NULL,
  "ip_hash" TEXT NOT NULL DEFAULT '',
  "nonce" TEXT NOT NULL DEFAULT '',
  "code_verifier" TEXT NOT NULL DEFAULT '',
  "target" TEXT NOT NULL DEFAULT 'app',
  "oauth_next" TEXT DEFAULT NULL,
  "trial_admin" INTEGER DEFAULT NULL,
  "stage" TEXT NOT NULL DEFAULT 'auth',
  "prelink_id" INTEGER DEFAULT NULL,
  "profile_json" TEXT DEFAULT NULL,
  "created_at" REAL NOT NULL,
  "expires_at" REAL NOT NULL
)
CREATE INDEX IF NOT EXISTS "idx_auth_flows_provider" ON "auth_flows" ("provider_id")
CREATE INDEX IF NOT EXISTS "idx_auth_flows_ip" ON "auth_flows" ("ip_hash")
CREATE INDEX IF NOT EXISTS "idx_auth_flows_expires" ON "auth_flows" ("expires_at")
ADD "state_hash" TEXT
ADD "provider_id" TEXT NOT NULL
ADD "browser_hash" TEXT NOT NULL
ADD "ip_hash" TEXT NOT NULL DEFAULT ''
ADD "nonce" TEXT NOT NULL DEFAULT ''
ADD "code_verifier" TEXT NOT NULL DEFAULT ''
ADD "target" TEXT NOT NULL DEFAULT 'app'
ADD "oauth_next" TEXT DEFAULT NULL
ADD "trial_admin" INTEGER DEFAULT NULL
ADD "stage" TEXT NOT NULL DEFAULT 'auth'
ADD "prelink_id" INTEGER DEFAULT NULL
ADD "profile_json" TEXT DEFAULT NULL
ADD "created_at" REAL NOT NULL
ADD "expires_at" REAL NOT NULL

-- auth_ext_sessions
CREATE TABLE IF NOT EXISTS "auth_ext_sessions" (
  "sid" TEXT PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "provider_id" TEXT NOT NULL,
  "idp_sid" TEXT DEFAULT NULL,
  "subject" TEXT NOT NULL,
  "id_token_enc" TEXT DEFAULT NULL,
  "expires_at" REAL NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)
CREATE INDEX IF NOT EXISTS "idx_auth_ext_sessions_idp" ON "auth_ext_sessions" ("provider_id", "idp_sid")
CREATE INDEX IF NOT EXISTS "idx_auth_ext_sessions_subject" ON "auth_ext_sessions" ("provider_id", "subject")
CREATE INDEX IF NOT EXISTS "idx_auth_ext_sessions_expires" ON "auth_ext_sessions" ("expires_at")
ADD "sid" TEXT
ADD "user_id" INTEGER NOT NULL
ADD "provider_id" TEXT NOT NULL
ADD "idp_sid" TEXT DEFAULT NULL
ADD "subject" TEXT NOT NULL
ADD "id_token_enc" TEXT DEFAULT NULL
ADD "expires_at" REAL NOT NULL

-- auth_trials
CREATE TABLE IF NOT EXISTS "auth_trials" (
  "provider_id" TEXT PRIMARY KEY,
  "result_json" TEXT NOT NULL
)
ADD "provider_id" TEXT
ADD "result_json" TEXT NOT NULL

-- schema_migrations
CREATE TABLE IF NOT EXISTS "schema_migrations" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT UNIQUE NOT NULL,
  "applied_at" REAL NOT NULL
)
ADD "name" TEXT NOT NULL
ADD "applied_at" REAL NOT NULL
