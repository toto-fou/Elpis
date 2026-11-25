// SPDX-License-Identifier: MIT
/** packages/db/src/schema/index.ts — the ordered reference table list (order = creation order, kept identical to the former schema.gen.ts) and the baseline constants. */
import type { Table } from "../schema";
import { users, groups, revokedSessions, userGroups } from "./accounts";
import {
  oauthClients,
  oauthCodes,
  oauthTokens,
  userIdentities,
  authProviderState,
  authPrelinks,
  authFlows,
  authExtSessions,
  authTrials,
} from "./auth";
import { axCredentials, axNodes, axSelectors, axTransitions } from "./ax";
import { chats, promptTemplates, savedPrompts, sessionMessages, sharedPrompts } from "./chats";
import { gitConnectors, llmConnectors, llmEnginePolicies, mcpSharedServers } from "./connectors";
import { editorActionCache, editorRoutines, editorRoutineRuns, editorWebhookDeliveries } from "./editor";
import { generatedImages, shellJobs, shellJobEvents } from "./jobs";
import { ragCollections, ragGrants, ragDocuments, ragJobs, ragHidden } from "./rag";
import { runs, sandboxPlacements, terminalSessions, toolTokens } from "./runs";
import { vaultSecrets } from "./secrets";
import { notifications, schemaMigrations, elpisLocks } from "./system";
import { dailyUsageReports, llmCalls, metricEvents, toolCallMetrics, usageEvents } from "./usage";

export const TABLES: readonly Table[] = [
  axCredentials,
  axNodes,
  axSelectors,
  axTransitions,
  users,
  chats,
  dailyUsageReports,
  editorActionCache,
  editorRoutines,
  editorRoutineRuns,
  editorWebhookDeliveries,
  gitConnectors,
  groups,
  llmCalls,
  llmConnectors,
  llmEnginePolicies,
  mcpSharedServers,
  metricEvents,
  notifications,
  promptTemplates,
  revokedSessions,
  runs,
  sandboxPlacements,
  savedPrompts,
  sessionMessages,
  sharedPrompts,
  terminalSessions,
  toolCallMetrics,
  toolTokens,
  oauthClients,
  oauthCodes,
  oauthTokens,
  usageEvents,
  userGroups,
  generatedImages,
  shellJobs,
  shellJobEvents,
  ragCollections,
  ragGrants,
  ragDocuments,
  ragJobs,
  ragHidden,
  vaultSecrets,
  userIdentities,
  authProviderState,
  authPrelinks,
  authFlows,
  authExtSessions,
  authTrials,
  schemaMigrations,
  elpisLocks,
];

export const BASELINE_COVERS: readonly string[] = [
  "0001_rename_toolbox_to_mcp",
  "0002_remove_dead_blocks",
  "0003_drop_agentic_tables",
  "0004_drop_agents_routines_tables",
  "0005_notifications_table",
  "0006_git_connectors",
  "0007_llm_connectors",
  "0008_chat_meta",
  "0009_revoked_sessions",
  "0010_mcp_shared_servers",
  "0011_usage_events",
  "0012_drop_unused_metric_index",
  "0013_encrypt_personal_mcp_auth",
  "0014_usage_thinking_tokens",
  "0015_mcp_headers_env",
  "0016_sandbox_placements",
  "0017_drop_scenarios",
  "0018_llm_engine_policies",
  "0019_llm_connector_engine_limits",
  "0020_prompt_templates",
  "0021_runs",
  "0022_tool_tokens",
  "0023_oauth",
  "0024_generated_images",
  "0025_usage_entree_inclusive",
  "0026_usage_tool_tokens",
];

export const MIGRATIONS_PYTHON: readonly string[] = [
  "0001_rename_toolbox_to_mcp",
  "0002_remove_dead_blocks",
  "0003_drop_agentic_tables",
  "0004_drop_agents_routines_tables",
  "0005_notifications_table",
  "0006_git_connectors",
  "0007_llm_connectors",
  "0008_chat_meta",
  "0009_revoked_sessions",
  "0010_mcp_shared_servers",
  "0011_usage_events",
  "0012_drop_unused_metric_index",
  "0013_encrypt_personal_mcp_auth",
  "0014_usage_thinking_tokens",
  "0015_mcp_headers_env",
  "0016_sandbox_placements",
  "0017_drop_scenarios",
  "0018_llm_engine_policies",
  "0019_llm_connector_engine_limits",
  "0020_prompt_templates",
  "0021_runs",
  "0022_tool_tokens",
  "0023_oauth",
  "0024_generated_images",
  "0025_usage_entree_inclusive",
  "0026_usage_tool_tokens",
];

export const FTS_SQLITE: readonly string[] = [
  "CREATE VIRTUAL TABLE IF NOT EXISTS session_messages_fts USING fts5(\n                content,\n                user_id    UNINDEXED,\n                app        UNINDEXED,\n                session_id UNINDEXED,\n                role       UNINDEXED,\n                content='session_messages',\n                content_rowid='id',\n                tokenize='unicode61 remove_diacritics 2'\n            )",
  "CREATE TRIGGER IF NOT EXISTS sm_ai AFTER INSERT ON session_messages BEGIN\n                INSERT INTO session_messages_fts(rowid, content, user_id, app, session_id, role)\n                VALUES (new.id, new.content, new.user_id, new.app, new.session_id, new.role);\n            END",
  "CREATE TRIGGER IF NOT EXISTS sm_ad AFTER DELETE ON session_messages BEGIN\n                INSERT INTO session_messages_fts(session_messages_fts, rowid, content, user_id, app, session_id, role)\n                VALUES('delete', old.id, old.content, old.user_id, old.app, old.session_id, old.role);\n            END",
  "CREATE TRIGGER IF NOT EXISTS sm_au AFTER UPDATE ON session_messages BEGIN\n                INSERT INTO session_messages_fts(session_messages_fts, rowid, content, user_id, app, session_id, role)\n                VALUES('delete', old.id, old.content, old.user_id, old.app, old.session_id, old.role);\n                INSERT INTO session_messages_fts(rowid, content, user_id, app, session_id, role)\n                VALUES (new.id, new.content, new.user_id, new.app, new.session_id, new.role);\n            END",
];
