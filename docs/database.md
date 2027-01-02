# Database

> Tables, columns and conventions of the SQLite database.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Database

SQLite 3 in WAL mode (`user_db/app.db`) by default; PostgreSQL optional
(`database` section, see [configuration](configuration/installation.md#database)).
No ORM: the code writes SQL with `?` placeholders and reads rows by name or by
position.

| Module (`packages/db/src/`) | Role |
|---|---|
| `base.ts`, `ouvrir.ts` | common contract (execution, transactions reentrant per async context, savepoints); opening according to settings |
| `sqlite.ts` | better-sqlite3: free reads, serialized writes and transactions, other processes' lock awaited without blocking |
| `postgres.ts`, `sql.ts` | pg: bounded pool, `?` → `$n`, values and errors reread as in SQLite |
| `schema/model.ts`, `schema/<domain>.ts` | declarative reference schema (tables, indexes, foreign keys), rendered for each engine; full text |
| `dialecte.ts` | what differs between engines: write start, inserted identifier, case-insensitive `LIKE`, local dates, JSON… |
| `init.ts`, `startup.ts`, `migration.ts` | schema creation and migrations under lock (`schema_migrations` table, registry `MIGRATIONS_TS`, implementations passed by `main`), permissions, cleanup at startup |
| `erreurs.ts` | errors classified like those of `sqlite3` (integrity, operation, data…) |

Copy between engines: `apps/core/src/ops/transfert.ts` (`./elpis db transfer`).
The configuration assistant reaches the database through the core
(`exploitation.mjs db check`, `admin`, `connecteur`).

An empty database receives the whole reference schema at once, and the migrations it
covers are stamped; an existing database receives its missing tables and columns,
then its pending migrations. Full text: FTS5 (SQLite),
`tsvector` + GIN with `unaccent` (PostgreSQL).
The tests run on each engine.

**TS migrations.** Numbered after the Python ones, their names form one registry
(`MIGRATIONS_TS`, `packages/db/src/migration.ts`) that every process knows: an empty database is
stamped with all of them, whichever process creates it. Their implementations are passed
explicitly by the process that applies them, `main` (`startDb({ migrations, ports })`, no
registration at import). Each runs in its own transaction, in registry order, with
`PRAGMA secure_delete` on (SQLite): `migrer(x, base, ctx)` reaches the vault and the former
Fernet key only through the ports of `ctx` (the Fernet port never creates a key) and returns
notes for the startup log; its security journal events are written once the outer transaction is
committed, and dropped if it is rolled back. A pending migration without an implementation in the
process (admin, tool host, commands), or that throws `MigrationDifferee`, is deferred: not
stamped, logged as info, and the ones after it wait. A failure is logged as an error and retried
at the next start. The registry (`MIGRATIONS_TS`) holds nine entries:

| Migration | What it does |
|---|---|
| `0027_vault_git` | moves the Git account tokens into the secrets vault |
| `0028_vault_llm_images` | moves the LLM connector keys and the image engine key into the vault |
| `0029_vault_mcp` | moves the MCP server secrets into the vault |
| `0030_git_account_scope` | gives each Git account a path scope (whole host, an organization or a repository); the unique index on the label is replaced by one per scope |
| `0031_remove_remote_code` | drops the Remote code tables and the former `opencode` personal tokens; a new database gets it stamped, with nothing to drop |
| `0032_connexion_entreprise` | enterprise sign-in: nothing to convert (the schema creates its columns and tables); only the former index on `revoked_sessions.revoked_at` is dropped, the purge now uses the one on `expires_at` |
| `0033_untitled_chats` | empties the default title once stored in French for a chat without a title; the interface shows it in its own language |
| `0034_project_public_ids` | gives each project the random id its address and the API use |
| `0035_access_rules` | copies into `access_rules` the servers opened to a group or an account (`llm_engine_policies`), and the network profile and the quota an administrator had set on an account (`users.settings_json`); the old places stay as they were and are no longer read |

**What a migration may do to an existing install.** It is forward only: there is no
down step, and a started install is never rolled back by the code. It is additive: it
adds tables, columns and indexes, and converts values it is told to move (into the vault,
for instance). It never drops a table and never deletes data an install holds (replacing an index is not deleting data). Removing a
feature therefore adds no clean-up migration: the feature's tables and rows stay in
place, nothing reads them any more, and the release note says what an administrator may
remove by hand. `0031` predates this rule: it is the one migration of the registry that dropped
tables and deleted rows, and none is to follow it.

`main` passes their implementations (`MIGRATIONS_DU_CORE`) with the core's ports
(`portsMigrationsDuCore`: `ranger` inserts a row as `creerSecret` does and returns its id, or
`null` when the vault rules refuse the value; `chiffrer(x, valeur, aad)` encrypts outside
`vault_secrets`, for routine webhook secrets). Then, still at startup and under the schema lock,
`main` runs the catch-ups of these migrations (`reprendreCoffreAuDemarrage`: kept LLM keys and the
image key, MCP values left outside the vault, former AX credentials); each one returns at once when
nothing is left, erases with `secure_delete` and writes the journal after commit. Last, it compacts
the database once, for the tables of the migrations it applied and those a catch-up removed old
values from (`VACUUM` and `wal_checkpoint(TRUNCATE)` on SQLite, `VACUUM FULL` of the tables on
PostgreSQL); an error there is logged and never blocks the start.

```mermaid
erDiagram
    users ||--o{ chats : "owns"
    users ||--o{ saved_prompts : ""
    users ||--o{ editor_routines : ""
    users ||--o{ notifications : ""
    users ||--o{ git_connectors : ""
    users }o--o{ groups : "user_groups"
    editor_routines ||--o{ editor_routine_runs : ""
```

### Tables

| Domain | Tables |
|---|---|
| **Accounts** | `users` (`settings_json`, `is_admin`, `must_change_pwd`, avatar), `groups`, `user_groups`, `access_rules` ([rights](configuration/rights.md)), `revoked_sessions` |
| **Sign-in** | `user_identities`, `auth_provider_state`, `auth_prelinks`, `auth_flows`, `auth_ext_sessions`, `auth_trials` (OpenID Connect), `oauth_clients`, `oauth_codes`, `oauth_tokens` (MCP clients), `tool_tokens` (personal tool tokens) |
| **Conversations** | `projects`, `chats` (`messages_json`, `meta_json` = state of the chat, `archived`), `chat_texts` (what a reader sees of a chat, for the search; made again by the next search once the chat has changed), `saved_prompts`, `shared_prompts`, `prompt_templates` |
| **Telemetry** | `usage_events` (consumption ledger, 1 row/turn), `metric_events` (counters), `tool_call_metrics`, `llm_calls` |
| **Memory** | `session_messages` + `session_messages_fts*` (FTS5) |
| **Runs and background jobs** | `runs` (one row per run: chat, routine, subagent), `shell_jobs`, `shell_job_events` |
| **Routines** | `editor_routines`, `editor_routine_runs`, `editor_webhook_deliveries` |
| **Desktop** | `editor_action_cache` (memory of live-targeting anchors) |
| **Connectors** | `git_connectors`, `llm_connectors`, `mcp_shared_servers` |
| **Secrets** | `vault_secrets` (one row per secret of an account, or of the instance when `user_id` is `NULL`; value encrypted, see [Secrets vault](secrets.md#secrets-vault)) |
| **Images** | `generated_images` (one row per image: account, conversation, model, relative path of the file and its thumbnail, duration measurements; `parent_id`: original of a version, `source`: `generated`, `edited` or `imported`, `pending`: variant not kept yet) |
| **Misc** | `notifications`, `terminal_sessions`, `sandbox_placements`, `ax_nodes` / `ax_selectors` / `ax_transitions` / `ax_credentials` |
| **Schema** | `schema_migrations` (migrations applied), `elpis_locks` (locks shared between processes) |

Reference schemas:

#### `users`

| Column | Type | Description |
|---|---|---|
| `id` | INTEGER PK | |
| `username` | TEXT UNIQUE | |
| `pass_salt` / `pass_hash` | TEXT | PBKDF2-HMAC-SHA256, 600,000 iterations, 16-byte salt; a hash in an older format is rewritten at the next sign-in |
| `created_at` | REAL | Unix timestamp |
| `is_admin` | INTEGER | |
| `must_change_pwd` | INTEGER | Set by an admin reset |
| `avatar` | TEXT | |
| `settings_json` | TEXT | Per-user settings (allowed keys: `apps/core/src/settings/document.ts`) |
| `session_min_ts` | REAL | Sessions opened before this date are refused |
| `suspended_at` / `suspended_by` | REAL / TEXT | Suspension of the account |
| `last_login_at` | REAL | |

#### `chats`

| Column | Type | Description |
|---|---|---|
| `id` | TEXT PK | Hex token |
| `user_id` | INTEGER | Owner |
| `title` | TEXT | |
| `messages_json` | TEXT | Full history (thinking **stripped** — live only) |
| `meta_json` | TEXT | State of the chat: tool toggles (categories + `ext:<id>` + `shared:<n>`), attached secrets, approval mode and approvals given, plan mode, to-do list, context bookkeeping |
| `updated_at` | REAL | Also serves as the optimistic concurrency token |
| `archived` / `archived_at` | INTEGER / REAL | Date of the last archive or restore |
| `project_id` | INTEGER | Project of the chat, `NULL` for none |

#### `editor_routines` / `editor_routine_runs`

`editor_routines`: `cron_expr`, `model`, `connector_id` (inference server,
NULL = built-in), `system_prompt`, `task_prompt`, `mcp_snapshot`,
`skills`, `thinking_mode`, `agents_enabled`, `enabled`, `last_fire_minute`,
`webhook_enabled`/`webhook_secret_enc`/`webhook_filter` (the webhook secret is encrypted
by the [secrets vault](secrets.md#secrets-vault); the old plain `webhook_secret` stays empty),
`trigger_after_id`/`trigger_after_on`.

`editor_routine_runs`: `status` (`waiting`/`running`/`ok`/`error`/`skipped`/`cancelled`),
`trigger`, tokens, `summary`, `error`, `tool_limit_reached`, `files`,
`worker_boot_id`, `heartbeat_at`.

### Conventions

- Timestamps in **Unix seconds** (REAL).
- Structured data as **serialized JSON** in TEXT columns.
- **Application-level** tenant isolation: every query carries `user_id`.
  No filtering on the database side: a query that forgets `user_id` reads the data of all accounts.
  The foreign keys of the reference schema are enforced (PRAGMA
  `foreign_keys=ON` on the SQLite pool, native in PostgreSQL).
- **Portable** SQL: quoted identifiers in the DDL (`"groups"`,
  `"key"`, `"trigger"`), existing-row columns qualified in an upsert
  (`table.col`), insert identifier through `insertId()`.
- Deleting a user = **application cascade**: chats, prompts,
  shares, sandbox, container, connectors, routines, notifications, memory,
  generated images (rows and files).
- **Secrets encrypted at rest**: the API keys of LLM connectors and of the image engine, the tokens
  of Git accounts and the secrets of MCP servers (personal and shared) in the
  [secrets vault](secrets.md#secrets-vault) (AES-256-GCM); Fernet (`@elpis/security`) is only read to move
  the former values in. The functions
  exposed to routes never return the secret — only `has_key` /
  `has_auth`. Only the host-side resolvers read the decrypted value. Website logins and HTTP
  authentication live in the [secrets vault](secrets.md#secrets-vault); the former site passwords of the AX
  memory (`ax_credentials`) are imported into it as unverified secrets and the table is emptied
  ([Imported AX credentials](secrets.md#imported-ax-credentials)).
