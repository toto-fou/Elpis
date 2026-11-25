index idx_action_cache_age ON editor_action_cache
CREATE INDEX "idx_action_cache_age" ON "editor_action_cache" ("updated_at")

index idx_auth_ext_sessions_expires ON auth_ext_sessions
CREATE INDEX "idx_auth_ext_sessions_expires" ON "auth_ext_sessions" ("expires_at")

index idx_auth_ext_sessions_idp ON auth_ext_sessions
CREATE INDEX "idx_auth_ext_sessions_idp" ON "auth_ext_sessions" ("provider_id", "idp_sid")

index idx_auth_ext_sessions_subject ON auth_ext_sessions
CREATE INDEX "idx_auth_ext_sessions_subject" ON "auth_ext_sessions" ("provider_id", "subject")

index idx_auth_flows_expires ON auth_flows
CREATE INDEX "idx_auth_flows_expires" ON "auth_flows" ("expires_at")

index idx_auth_flows_ip ON auth_flows
CREATE INDEX "idx_auth_flows_ip" ON "auth_flows" ("ip_hash")

index idx_auth_flows_provider ON auth_flows
CREATE INDEX "idx_auth_flows_provider" ON "auth_flows" ("provider_id")

index idx_auth_prelinks_expected ON auth_prelinks
CREATE UNIQUE INDEX "idx_auth_prelinks_expected" ON "auth_prelinks" ("provider_id", "expected")

index idx_auth_prelinks_user ON auth_prelinks
CREATE UNIQUE INDEX "idx_auth_prelinks_user" ON "auth_prelinks" ("user_id")

index idx_ax_nodes_parent ON ax_nodes
CREATE INDEX "idx_ax_nodes_parent" ON "ax_nodes" ("parent_id")

index idx_ax_nodes_site_path ON ax_nodes
CREATE INDEX "idx_ax_nodes_site_path" ON "ax_nodes" ("site", "path", "stale")

index idx_ax_sel_node ON ax_selectors
CREATE INDEX "idx_ax_sel_node" ON "ax_selectors" ("node_id")

index idx_ax_trans_from ON ax_transitions
CREATE INDEX "idx_ax_trans_from" ON "ax_transitions" ("site", "from_path")

index idx_ax_trans_to ON ax_transitions
CREATE INDEX "idx_ax_trans_to" ON "ax_transitions" ("site", "to_path")

index idx_chats_user_archived ON chats
CREATE INDEX "idx_chats_user_archived" ON "chats" ("user_id", "archived", "updated_at" DESC)

index idx_chats_user_updated ON chats
CREATE INDEX "idx_chats_user_updated" ON "chats" ("user_id", "updated_at" DESC)

index idx_daily_reports_created ON daily_usage_reports
CREATE INDEX "idx_daily_reports_created" ON "daily_usage_reports" ("created_at" DESC)

index idx_editor_routines_enabled ON editor_routines
CREATE INDEX "idx_editor_routines_enabled" ON "editor_routines" ("enabled") WHERE enabled=1

index idx_editor_routines_owner ON editor_routines
CREATE INDEX "idx_editor_routines_owner" ON "editor_routines" ("owner_user_id")

index idx_editor_runs_routine ON editor_routine_runs
CREATE INDEX "idx_editor_runs_routine" ON "editor_routine_runs" ("routine_id", "started_at" DESC)

index idx_editor_runs_running ON editor_routine_runs
CREATE INDEX "idx_editor_runs_running" ON "editor_routine_runs" ("owner_user_id", "status") WHERE status='running'

index idx_editor_webhook_deliveries_received ON editor_webhook_deliveries
CREATE INDEX "idx_editor_webhook_deliveries_received" ON "editor_webhook_deliveries" ("received_at")

index idx_generated_images_chat ON generated_images
CREATE INDEX "idx_generated_images_chat" ON "generated_images" ("user_id", "chat_id")

index idx_generated_images_model ON generated_images
CREATE INDEX "idx_generated_images_model" ON "generated_images" ("model", "created_at")

index idx_generated_images_user ON generated_images
CREATE INDEX "idx_generated_images_user" ON "generated_images" ("user_id", "created_at")

index idx_gitconn_owner_host ON git_connectors
CREATE INDEX "idx_gitconn_owner_host" ON "git_connectors" ("owner_user_id", "host")

index idx_gitconn_owner_host_path ON git_connectors
CREATE UNIQUE INDEX "idx_gitconn_owner_host_path" ON "git_connectors" ("owner_user_id", "host", "path")

index idx_llm_calls_status ON llm_calls
CREATE INDEX "idx_llm_calls_status" ON "llm_calls" ("status", "ts" DESC) WHERE status != 'ok'

index idx_llm_calls_ts ON llm_calls
CREATE INDEX "idx_llm_calls_ts" ON "llm_calls" ("ts" DESC)

index idx_llm_calls_user ON llm_calls
CREATE INDEX "idx_llm_calls_user" ON "llm_calls" ("user_id", "ts" DESC)

index idx_llmconn_owner ON llm_connectors
CREATE INDEX "idx_llmconn_owner" ON "llm_connectors" ("owner_user_id")

index idx_llmconn_scope ON llm_connectors
CREATE INDEX "idx_llmconn_scope" ON "llm_connectors" ("scope")

index idx_mcpshared_enabled ON mcp_shared_servers
CREATE INDEX "idx_mcpshared_enabled" ON "mcp_shared_servers" ("enabled")

index idx_metrics_type_date ON metric_events
CREATE INDEX "idx_metrics_type_date" ON "metric_events" ("event_type", "created_at" DESC)

index idx_notif_user_unread ON notifications
CREATE INDEX "idx_notif_user_unread" ON "notifications" ("owner_user_id", "read_at", "created_at")

index idx_oauth_codes_expires ON oauth_codes
CREATE INDEX "idx_oauth_codes_expires" ON "oauth_codes" ("expires_at")

index idx_oauth_tokens_grant ON oauth_tokens
CREATE INDEX "idx_oauth_tokens_grant" ON "oauth_tokens" ("grant_id")

index idx_oauth_tokens_user ON oauth_tokens
CREATE INDEX "idx_oauth_tokens_user" ON "oauth_tokens" ("user_id", "kind")

index idx_prompt_templates_user ON prompt_templates
CREATE INDEX "idx_prompt_templates_user" ON "prompt_templates" ("user_id")

index idx_rag_collections_visibility ON rag_collections
CREATE INDEX "idx_rag_collections_visibility" ON "rag_collections" ("visibility")

index idx_rag_documents_added_by ON rag_documents
CREATE INDEX "idx_rag_documents_added_by" ON "rag_documents" ("added_by")

index idx_rag_documents_sha256 ON rag_documents
CREATE INDEX "idx_rag_documents_sha256" ON "rag_documents" ("collection_id", "sha256")

index idx_rag_documents_status ON rag_documents
CREATE INDEX "idx_rag_documents_status" ON "rag_documents" ("collection_id", "status")

index idx_rag_grants_principal ON rag_grants
CREATE INDEX "idx_rag_grants_principal" ON "rag_grants" ("principal_type", "principal_id")

index idx_rag_hidden_collection ON rag_hidden
CREATE INDEX "idx_rag_hidden_collection" ON "rag_hidden" ("collection_id")

index idx_rag_jobs_collection ON rag_jobs
CREATE INDEX "idx_rag_jobs_collection" ON "rag_jobs" ("collection_id", "status")

index idx_rag_jobs_owner ON rag_jobs
CREATE INDEX "idx_rag_jobs_owner" ON "rag_jobs" ("owner_user_id", "status")

index idx_rag_jobs_status ON rag_jobs
CREATE INDEX "idx_rag_jobs_status" ON "rag_jobs" ("status", "created_at")

index idx_revoked_sessions_expires ON revoked_sessions
CREATE INDEX "idx_revoked_sessions_expires" ON "revoked_sessions" ("expires_at")

index idx_runs_chat ON runs
CREATE INDEX "idx_runs_chat" ON "runs" ("chat_id", "started_at")

index idx_runs_parent ON runs
CREATE INDEX "idx_runs_parent" ON "runs" ("parent_id")

index idx_runs_running ON runs
CREATE INDEX "idx_runs_running" ON "runs" ("status", "started_at") WHERE status = 'running'

index idx_runs_started ON runs
CREATE INDEX "idx_runs_started" ON "runs" ("started_at" DESC)

index idx_runs_user ON runs
CREATE INDEX "idx_runs_user" ON "runs" ("user_id", "started_at" DESC)

index idx_sandbox_placements_host ON sandbox_placements
CREATE INDEX "idx_sandbox_placements_host" ON "sandbox_placements" ("host_id")

index idx_shell_job_events_pending ON shell_job_events
CREATE INDEX "idx_shell_job_events_pending" ON "shell_job_events" ("user_id", "chat_id", "delivered_at")

index idx_shell_jobs_chat ON shell_jobs
CREATE INDEX "idx_shell_jobs_chat" ON "shell_jobs" ("user_id", "chat_id")

index idx_shell_jobs_user ON shell_jobs
CREATE INDEX "idx_shell_jobs_user" ON "shell_jobs" ("user_id", "state")

index idx_sm_session ON session_messages
CREATE INDEX "idx_sm_session" ON "session_messages" ("user_id", "app", "session_id")

index idx_sm_ts ON session_messages
CREATE INDEX "idx_sm_ts" ON "session_messages" ("ts")

index idx_sm_user ON session_messages
CREATE INDEX "idx_sm_user" ON "session_messages" ("user_id", "ts" DESC)

index idx_tcm_run ON tool_call_metrics
CREATE INDEX "idx_tcm_run" ON "tool_call_metrics" ("run_id", "ts")

index idx_tcm_status ON tool_call_metrics
CREATE INDEX "idx_tcm_status" ON "tool_call_metrics" ("status", "ts" DESC) WHERE status != 'success'

index idx_tcm_tool ON tool_call_metrics
CREATE INDEX "idx_tcm_tool" ON "tool_call_metrics" ("tool_name", "ts" DESC)

index idx_tcm_ts ON tool_call_metrics
CREATE INDEX "idx_tcm_ts" ON "tool_call_metrics" ("ts")

index idx_tcm_user ON tool_call_metrics
CREATE INDEX "idx_tcm_user" ON "tool_call_metrics" ("user_id", "ts" DESC)

index idx_term_sessions_uid ON terminal_sessions
CREATE INDEX "idx_term_sessions_uid" ON "terminal_sessions" ("uid", "tid")

index idx_tool_tokens_user ON tool_tokens
CREATE INDEX "idx_tool_tokens_user" ON "tool_tokens" ("user_id", "kind")

index idx_usage_model_ts ON usage_events
CREATE INDEX "idx_usage_model_ts" ON "usage_events" ("model", "ts" DESC)

index idx_usage_run ON usage_events
CREATE INDEX "idx_usage_run" ON "usage_events" ("run_id")

index idx_usage_source_ts ON usage_events
CREATE INDEX "idx_usage_source_ts" ON "usage_events" ("source", "ts" DESC)

index idx_usage_status_ts ON usage_events
CREATE INDEX "idx_usage_status_ts" ON "usage_events" ("status", "ts" DESC) WHERE status != 'ok'

index idx_usage_ts ON usage_events
CREATE INDEX "idx_usage_ts" ON "usage_events" ("ts" DESC)

index idx_usage_user_ts ON usage_events
CREATE INDEX "idx_usage_user_ts" ON "usage_events" ("user_id", "ts" DESC)

index idx_user_groups_group ON user_groups
CREATE INDEX "idx_user_groups_group" ON "user_groups" ("group_id")

index idx_user_groups_user ON user_groups
CREATE INDEX "idx_user_groups_user" ON "user_groups" ("user_id")

index idx_user_identities_subject ON user_identities
CREATE UNIQUE INDEX "idx_user_identities_subject" ON "user_identities" ("provider_id", "subject")

index idx_user_identities_user ON user_identities
CREATE UNIQUE INDEX "idx_user_identities_user" ON "user_identities" ("user_id")

index idx_vault_secrets_owner_name ON vault_secrets
CREATE UNIQUE INDEX "idx_vault_secrets_owner_name" ON "vault_secrets" ((COALESCE(user_id, 0)), "name")

table auth_ext_sessions ON auth_ext_sessions
CREATE TABLE "auth_ext_sessions" (
  "sid" TEXT PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "provider_id" TEXT NOT NULL,
  "idp_sid" TEXT DEFAULT NULL,
  "subject" TEXT NOT NULL,
  "id_token_enc" TEXT DEFAULT NULL,
  "expires_at" REAL NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)

table auth_flows ON auth_flows
CREATE TABLE "auth_flows" (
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

table auth_prelinks ON auth_prelinks
CREATE TABLE "auth_prelinks" (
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

table auth_provider_state ON auth_provider_state
CREATE TABLE "auth_provider_state" (
  "provider_id" TEXT PRIMARY KEY,
  "tested_hash" TEXT DEFAULT NULL
)

table auth_trials ON auth_trials
CREATE TABLE "auth_trials" (
  "provider_id" TEXT PRIMARY KEY,
  "result_json" TEXT NOT NULL
)

table ax_credentials ON ax_credentials
CREATE TABLE "ax_credentials" (
  "owner" TEXT NOT NULL DEFAULT '',
  "site" TEXT NOT NULL,
  "username" TEXT NOT NULL,
  "password" TEXT NOT NULL,
  "last_ok" REAL,
  "use_count" INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY ("owner", "site")
)

table ax_nodes ON ax_nodes
CREATE TABLE "ax_nodes" (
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

table ax_selectors ON ax_selectors
CREATE TABLE "ax_selectors" (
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

table ax_transitions ON ax_transitions
CREATE TABLE "ax_transitions" (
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

table chats ON chats
CREATE TABLE "chats" (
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

table daily_usage_reports ON daily_usage_reports
CREATE TABLE "daily_usage_reports" (
  "date" TEXT PRIMARY KEY,
  "payload_json" TEXT NOT NULL,
  "created_at" REAL NOT NULL
)

table editor_action_cache ON editor_action_cache
CREATE TABLE "editor_action_cache" (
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

table editor_routine_runs ON editor_routine_runs
CREATE TABLE "editor_routine_runs" (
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

table editor_routines ON editor_routines
CREATE TABLE "editor_routines" (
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

table editor_webhook_deliveries ON editor_webhook_deliveries
CREATE TABLE "editor_webhook_deliveries" (
  "delivery_id" TEXT NOT NULL,
  "routine_id" INTEGER NOT NULL,
  "received_at" REAL NOT NULL,
  PRIMARY KEY ("delivery_id", "routine_id")
)

table generated_images ON generated_images
CREATE TABLE "generated_images" (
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

table git_connectors ON git_connectors
CREATE TABLE "git_connectors" (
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

table groups ON groups
CREATE TABLE "groups" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT UNIQUE NOT NULL,
  "description" TEXT,
  "created_at" REAL NOT NULL
)

table llm_calls ON llm_calls
CREATE TABLE "llm_calls" (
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

table llm_connectors ON llm_connectors
CREATE TABLE "llm_connectors" (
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

table llm_engine_policies ON llm_engine_policies
CREATE TABLE "llm_engine_policies" (
  "principal_type" TEXT NOT NULL CHECK (principal_type IN ('user', 'group')),
  "principal_id" INTEGER NOT NULL,
  "engine_keys" TEXT,
  "can_manage_models" INTEGER,
  "updated_at" REAL NOT NULL,
  PRIMARY KEY ("principal_type", "principal_id")
)

table mcp_shared_servers ON mcp_shared_servers
CREATE TABLE "mcp_shared_servers" (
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

table metric_events ON metric_events
CREATE TABLE "metric_events" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "event_type" TEXT NOT NULL,
  "value" REAL,
  "tags_json" TEXT,
  "created_at" REAL NOT NULL,
  "user_id" INTEGER
)

table notifications ON notifications
CREATE TABLE "notifications" (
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

table oauth_clients ON oauth_clients
CREATE TABLE "oauth_clients" (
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

table oauth_codes ON oauth_codes
CREATE TABLE "oauth_codes" (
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

table oauth_tokens ON oauth_tokens
CREATE TABLE "oauth_tokens" (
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

table prompt_templates ON prompt_templates
CREATE TABLE "prompt_templates" (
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

table rag_collections ON rag_collections
CREATE TABLE "rag_collections" (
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

table rag_documents ON rag_documents
CREATE TABLE "rag_documents" (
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

table rag_grants ON rag_grants
CREATE TABLE "rag_grants" (
  "collection_id" TEXT NOT NULL,
  "principal_type" TEXT NOT NULL CHECK (principal_type IN ('user', 'group')),
  "principal_id" INTEGER NOT NULL,
  "created_at" REAL NOT NULL,
  PRIMARY KEY ("collection_id", "principal_type", "principal_id"),
  FOREIGN KEY ("collection_id") REFERENCES "rag_collections"("id") ON DELETE CASCADE
)

table rag_hidden ON rag_hidden
CREATE TABLE "rag_hidden" (
  "user_id" INTEGER NOT NULL,
  "collection_id" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  PRIMARY KEY ("user_id", "collection_id"),
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  FOREIGN KEY ("collection_id") REFERENCES "rag_collections"("id") ON DELETE CASCADE
)

table rag_jobs ON rag_jobs
CREATE TABLE "rag_jobs" (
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

table revoked_sessions ON revoked_sessions
CREATE TABLE "revoked_sessions" (
  "sid" TEXT PRIMARY KEY,
  "user_id" INTEGER,
  "revoked_at" REAL NOT NULL,
  "expires_at" REAL DEFAULT 0
)

table runs ON runs
CREATE TABLE "runs" (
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

table sandbox_placements ON sandbox_placements
CREATE TABLE "sandbox_placements" (
  "user_id" INTEGER PRIMARY KEY,
  "host_id" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  "updated_at" REAL NOT NULL
)

table saved_prompts ON saved_prompts
CREATE TABLE "saved_prompts" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
)

table schema_migrations ON schema_migrations
CREATE TABLE "schema_migrations" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "name" TEXT UNIQUE NOT NULL,
  "applied_at" REAL NOT NULL
)

table session_messages ON session_messages
CREATE TABLE "session_messages" (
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

table session_messages_fts ON session_messages_fts
CREATE VIRTUAL TABLE session_messages_fts USING fts5(
                content,
                user_id    UNINDEXED,
                app        UNINDEXED,
                session_id UNINDEXED,
                role       UNINDEXED,
                content='session_messages',
                content_rowid='id',
                tokenize='unicode61 remove_diacritics 2'
            )

table session_messages_fts_config ON session_messages_fts_config
CREATE TABLE 'session_messages_fts_config'(k PRIMARY KEY, v) WITHOUT ROWID

table session_messages_fts_data ON session_messages_fts_data
CREATE TABLE 'session_messages_fts_data'(id INTEGER PRIMARY KEY, block BLOB)

table session_messages_fts_docsize ON session_messages_fts_docsize
CREATE TABLE 'session_messages_fts_docsize'(id INTEGER PRIMARY KEY, sz BLOB)

table session_messages_fts_idx ON session_messages_fts_idx
CREATE TABLE 'session_messages_fts_idx'(segid, term, pgno, PRIMARY KEY(segid, term)) WITHOUT ROWID

table shared_prompts ON shared_prompts
CREATE TABLE "shared_prompts" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "from_user_id" INTEGER NOT NULL,
  "to_user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "created_at" REAL NOT NULL,
  FOREIGN KEY ("to_user_id") REFERENCES "users"("id"),
  FOREIGN KEY ("from_user_id") REFERENCES "users"("id")
)

table shell_job_events ON shell_job_events
CREATE TABLE "shell_job_events" (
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

table shell_jobs ON shell_jobs
CREATE TABLE "shell_jobs" (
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

table sqlite_sequence ON sqlite_sequence
CREATE TABLE sqlite_sequence(name,seq)

table terminal_sessions ON terminal_sessions
CREATE TABLE "terminal_sessions" (
  "id" TEXT PRIMARY KEY,
  "uid" INTEGER NOT NULL,
  "tid" INTEGER,
  "name" TEXT NOT NULL DEFAULT 'Terminal',
  "created_at" INTEGER NOT NULL,
  "last_connected_at" INTEGER NOT NULL
)

table tool_call_metrics ON tool_call_metrics
CREATE TABLE "tool_call_metrics" (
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

table tool_tokens ON tool_tokens
CREATE TABLE "tool_tokens" (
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

table usage_events ON usage_events
CREATE TABLE "usage_events" (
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

table user_groups ON user_groups
CREATE TABLE "user_groups" (
  "user_id" INTEGER NOT NULL,
  "group_id" INTEGER NOT NULL,
  PRIMARY KEY ("user_id", "group_id"),
  FOREIGN KEY ("group_id") REFERENCES "groups"("id") ON DELETE CASCADE,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
)

table user_identities ON user_identities
CREATE TABLE "user_identities" (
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

table users ON users
CREATE TABLE "users" (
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

table vault_secrets ON vault_secrets
CREATE TABLE "vault_secrets" (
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

trigger sm_ad ON session_messages
CREATE TRIGGER sm_ad AFTER DELETE ON session_messages BEGIN
                INSERT INTO session_messages_fts(session_messages_fts, rowid, content, user_id, app, session_id, role)
                VALUES('delete', old.id, old.content, old.user_id, old.app, old.session_id, old.role);
            END

trigger sm_ai ON session_messages
CREATE TRIGGER sm_ai AFTER INSERT ON session_messages BEGIN
                INSERT INTO session_messages_fts(rowid, content, user_id, app, session_id, role)
                VALUES (new.id, new.content, new.user_id, new.app, new.session_id, new.role);
            END

trigger sm_au ON session_messages
CREATE TRIGGER sm_au AFTER UPDATE ON session_messages BEGIN
                INSERT INTO session_messages_fts(session_messages_fts, rowid, content, user_id, app, session_id, role)
                VALUES('delete', old.id, old.content, old.user_id, old.app, old.session_id, old.role);
                INSERT INTO session_messages_fts(rowid, content, user_id, app, session_id, role)
                VALUES (new.id, new.content, new.user_id, new.app, new.session_id, new.role);
            END
