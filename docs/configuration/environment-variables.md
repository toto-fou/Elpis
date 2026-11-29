# Environment variables

Any `config.json` value can be overridden by the environment, which
**always takes precedence**. A variable that is set but **empty** is treated
as missing.

## Inference

| Variable | JSON key | Default | Description |
|---|---|---|---|
| `LLAMA_IP` | `llama.ip` | `127.0.0.1` | Engine address |
| `LLAMA_PORT` | `llama.port` | `8080` | Port |
| `LLAMA_URL` | `llama.url` | derived | Server base (`/v1` or `/v1/chat/completions` accepted) — takes precedence over IP/PORT |
| `LLAMA_API_KEY` | `llama.api_key` | empty | Default engine key (`Authorization: Bearer`), never displayed |
| `LLAMA_MODEL` | `llama.model` | `local-model` | Default model |
| `LLAMA_ENGINE` | `llama.engine` | `llamacpp` | `llamacpp` \| `vllm` \| `sglang` \| `generic` (the declared type is authoritative) |
| `LLAMA_TIMEOUT_SEC` | `llama.timeout_sec` | `600` | Request timeout |
| `LLAMA_RETRIES` | `llama.retries` | `3` | Attempts |
| `LLAMA_RETRY_BACKOFF_SEC` | `llama.retry_backoff_sec` | `0.6` | Backoff base |
| `LLAMA_RETRY_BACKOFF_CAP_S` | `llama.retry_backoff_cap_s` | `15` | Full-jitter cap |
| `LLAMA_LOADING_WAIT_S` | `llama.loading_wait_s` | `90` | Wait for "model loading" (503 → `/health` probe) |
| `LLAMA_MAX_CONCURRENCY` | `llama.max_concurrency` | `4` | llama.cpp: fallback if `/props.total_slots` is unavailable (vLLM and SGLang batch requests themselves) |
| `ELPIS_LLM_SLOTS_DIR` | — | `/tmp/elpis_llm_slots` | llama-server slots shared by all processes (one locked file per slot); must belong to the service account |
| `LLAMA_MAX_MODELS` | `llama.max_models` | `1` | Simultaneous models on the server |
| `LLAMA_MAX_TOOL_ITERATIONS` | `llama.max_tool_iterations` | `200` | Max **productive** iterations per turn |
| `LLAMA_TOOL_TIMEOUT_S` | `llama.tool_timeout_s` | `300` | Hard limit per tool call |
| `LLAMA_TOOL_LOOP_MAX_S` | `llama.tool_loop_max_s` | `0` (off) | Wall-clock budget of a tool-using turn: when it runs out, the generation in progress is cut (received text kept), then a synthesis turn without tools |
| `LLAMA_THINKING_BUDGET_TOKENS` | `llama.thinking_budget_tokens` | `8192` | Thinking budget (plain chat; clamped `[512..131072]`, llama.cpp alias `reasoning_budget_tokens`) |
| `LLAMA_MAX_TOKENS_CHAT` | `llama.max_tokens_chat` | `16384` | Theoretical generation cap (chat mode): "Auto" length and output reserve. A length chosen in the Generation panel is bounded only by the free room in the window (window − estimated prompt − margin), for all engines |
| `LLAMA_MAX_TOKENS_THINKING` | `llama.max_tokens_thinking` | `24576` | Theoretical cap (thinking mode) — mostly serves the **prompt reserve** since `thinking_output_uncapped` |
| `LLAMA_THINKING_OUTPUT_UNCAPPED` | `llama.thinking_output_uncapped` | `true` | **Local** thinking mode: no `max_tokens` sent (long reasoning not cut off; aligned with Open WebUI / the llama.cpp webui) |
| `LLAMA_THINK_RESUME_MAX` | `llama.think_resume_max` | `6` | Max auto-resumes of a cut-off reasoning (`finish=length` in the middle of `<think>`) per LLM call; `0` = off |
| `LLAMA_THINK_RESUME_TOTAL_TOKENS` | `llama.think_resume_total_tokens` | `131072` | Total thinking budget accumulated across a chain of auto-resumes |

> ⚠️ `LLAMA_MAX_MSGS` was **removed**. Clamping by *number* of
> messages silently cut the history. The only limit is now
> the **token** budget; beyond it, the server answers "context exceeded"
> (`KIND_CONTEXT_OVERFLOW`) with a clear user message.

## Context, compaction, pruning

| Variable | JSON key | Default | Description |
|---|---|---|---|
| `APP_COMPACTION_BUFFER_TOKENS` | `llm.compaction.buffer_tokens` | `0` (auto) | Margin under the ceiling (`min(20k, 10 % n_ctx)`) |
| `APP_COMPACTION_PARTIAL_TARGET_RATIO` | `llm.compaction.partial_target_ratio` | `0.6` | Target of a partial compaction |
| `APP_COMPACTIONS_PER_RUN_MAX` | `llm.compaction.per_run_max` | `8` | Successful compactions per run (floor scaled to the iteration budget) |
| `APP_COMPRESSION_MODEL` | `llm.compression.external_model` | — | Model dedicated to the summary |
| `APP_COMPRESSION_ENDPOINT_URL` | `llm.compression.endpoint_url` | — | Dedicated endpoint (OpenAI path completed) |
| `APP_COMPRESSION_ENDPOINT_MODEL` | `llm.compression.endpoint_model` | — | Model on this endpoint |
| `APP_COMPRESSION_ENDPOINT_TIMEOUT_SEC` | … | `120` | Timeout |
| `APP_COMPRESSION_MAX_PER_CHAT` | `llm.compression.max_per_chat` | `12` | Hard cap (auto **and** manual); `0` = unlimited |
| `APP_PRUNE_PROTECT_TOKENS` | `llm.prune.protect_tokens` | `0` (auto 20 % n_ctx) | Recent window never pruned |
| `APP_PRUNE_MIN_TOKENS` | `llm.prune.min_tokens` | `0` (auto) | Minimum gain to commit a pass |
| `APP_PRUNE_EVERY_ITERS` | `llm.prune.every_iters` | `10` | Pruning cadence **during** a run (0 = end of turn) |
| `APP_CTX_IMAGE_TOKEN_COST` | `llm.ctx_image_token_cost` | `1500` | Flat cost of an image (deliberately overestimates) |

> **Inert keys.** `trigger_after_turns`, `compress_every`, `pct_of_ctx`,
> `cooldown_iters`, `min_growth_tokens` linger in old `config.json` files:
> nothing reads them anymore. The compaction trigger is a **single
> occupancy rule** — when the real prompt reaches `usable = n_ctx − generation
> cap − buffer`. Do not document them as levers.

## Subagents

| Variable | JSON key | Default |
|---|---|---|
| `APP_TASK_CHILD_TIMEOUT_S` | `llm.task.child_timeout_s` | `3600` — **hard** timeout of a subagent, cap of `task`'s `max_seconds`, counted from entry into `task`, wait for an engine slot included (`queued_s` of the report; `duration_s` starts from that slot); the agent must finish before its soft deadline, `timeout − reserve` (reserve: `min(⅓ of the timeout, max(120 s, timeout / 10))`, enough to write the synthesis): at that deadline, the generation in progress is cut and so is each of its tool calls (at most 3 s later), then the agent writes its report; at the hard timeout (engine stuck or too slow), the report returned is the synthesis already produced, or a partial report assembled by the harness |
| `APP_TASK_SUBAGENT_DEPTH` | `llm.task.subagent_depth` | `1` — **no effect** in TS: a subagent never launches a subagent (read for `config.json` compatibility) |
| `APP_TASK_RESUME_TTL_S` | `llm.task.resume_ttl_s` | `21600` |
| `APP_TASK_RESUME_MAX` | `llm.task.resume_max` | `200` |
| `APP_TASK_MAX_ITERS_EXPLORE` / `_IMPLEMENT` / `_VERIFY` / `_WEB` / `_PR` | `llm.task.max_iters.*` | `60` / `100` / `60` / `60` / `40` |
| `APP_TASK_MAX_ITERS_CUSTOM` | `llm.task.max_iters.custom` | value of `_GENERAL` |
| `APP_TASK_MAX_ITERS_GENERAL` | `llm.task.max_iters.general` | `80` (fallback for custom agents) |
| — | `llm.task.enabled` | `true` (master switch) |

## Application

| Variable | JSON key | Default | Description |
|---|---|---|---|
| `APP_CONFIG_PATH` | — | `config.json` (root) | Config path |
| `APP_CONTEXT_CONFIG` | `app.context_config_path` | `packages/config/context_config.json` | LLM texts |
| `APP_DB_PATH` | `app.db_path` | `user_db/app.db` | SQLite file (default engine) |
| `APP_SESSION_SECRET` | `app.session_secret` | `user_db/.session_secret` | Session signing |
| `APP_SESSION_SECRET_FILE` | — | — | File holding the session secret, after `APP_SESSION_SECRET` and before `app.session_secret`, then ignored: read only, never created nor replaced; missing, unreadable or shorter than 40 characters, the start is refused. Set by the units to the key handed by systemd (`%d/session.secret`) |
| `APP_ENCRYPTION_KEY` | `app.encryption_key` | `.encryption_key` next to the database | Legacy (Fernet) encryption key |
| `APP_ENCRYPTION_KEY_PATH` | — | — | File holding the legacy encryption key, after `APP_ENCRYPTION_KEY` and before `app.encryption_key`, then ignored: read only, never created (`.encryption_key` is then ignored); missing or invalid, encryption is unavailable (`CRITICAL` in the log). Set by the units to the key handed by systemd (`%d/encryption.key`) |
| `APP_MAX_RECENT_CHATS` | `app.max_recent_chats` | `100` | Max active conversations — **destructive** beyond it (see below); re-read live |
| `APP_SANDBOX_DIR` | `app.sandbox_dir` | `user_sandboxes` | Sandbox root (propagated as an absolute path) |
| `APP_SKILLS_DIR` / `APP_USER_SKILLS_DIR` | `skills.dir` / `skills.user_dir` | `user_db/global_skills` / `user_skills` | Skill stores: instance library of the administrators (with the `learned/` drafts) / personal stores |
| `APP_SHIPPED_SKILLS_DIR` | — | `apps/core/skills` | Skills shipped with the application, read only, under the instance library (the tests point it elsewhere) |
| `APP_SKINS_DIR` | `skins.dir` | `user_skins` | Skins imported or created from the console (one `<id>/` subfolder per skin) |
| `APP_MAX_UPLOAD_MB` | `app.max_upload_mb` | `50` | Cap per uploaded file |
| `APP_BUILD_ID` | — | auto | Asset cache busting |
| `APP_MODE` | — | `main` | `main` \| `admin` \| `full` (missing or invalid → `main`) |
| `APP_SERVICE` | — | `main` | Log tag (`./elpis start` sets it per service) |
| `ADMIN_PUBLIC_URL` / `MAIN_PUBLIC_URL` | — | — | External URLs (automatic localhost rewrite) |
| `APP_LLM_SCHEDULING` | `llm.scheduling_mode` | `auto` | `auto` \| `classic` \| `optimized` |
| `APP_GIT_TOOL_TIMEOUT_S` | `tools.git.timeout_s` | `60` | Local Git commands |
| `APP_*_RETENTION_DAYS` | `maintenance.*_retention_days` | 90 to 400 depending on the table | Retention (`0` = no purge); the one for `usage_events` also applies to runs (`runs`) |
| `APP_MAINTENANCE_HOUR` | `maintenance.hour` | `6` | Hour of the daily pass |

## Journals

Variables read by the services and by `./elpis audit`; the units set the first two when
`sudo ./elpis audit setup` has created the folders.

| Variable | Default | Description |
|---|---|---|
| `ELPIS_AUDIT_DIR` | `/var/lib/elpis/audit` if writable, otherwise `logs/audit` in the repository | Folder of the security journal |
| `ELPIS_AUDIT_KEY_PATH` | `/etc/elpis/audit.key` | Signing key of the security journal (32 bytes at least); without a usable key, lines are written unsigned. `ELPIS_AUDIT_KEY_REQUIRED=1` (set by `elpis` with `ELPIS_AUDIT_DIR`) makes that loud: one `[CRITICAL]` line and one `audit.key.unavailable` event per process. Keys handed by systemd: set by the units of main, the console and the tool host (`%d/audit.key`) |
| `ELPIS_APP_LOG_DIR` | `user_db/logs` of the repository (`/var/log/elpis` under systemd) | Folder of the access log `app.log.jsonl` |
| `ELPIS_APP_LOG_MAX_MO` | `8` | Size in MB at which `app.log.jsonl` is rotated (1 to 1024) |
| `ELPIS_APP_LOG_ROTATIONS` | `3` | Rotated files kept, `app.log.jsonl.1` to `.N` (1 to 50) |
| `ACCESS_LOG_TRUSTED_PROXIES` | `127.0.0.0/8,::1` | Proxies (addresses or networks, comma-separated) whose `X-Forwarded-For` is believed for the client address of the access log and of the security journal |
| `ELPIS_GROUPE_JOURNAL` | `elpis-journal` | Group that reads the journal folders (`audit setup`; `adm` is accepted) |
| `ELPIS_GROUPE_CLE` | `elpis-cle` | Group of the signing key when the service account's primary group is not its own (`audit setup`); with one account per service, group of the keys of main and the console, also set in their units (group of the remote backup credentials the console writes) |
| `ELPIS_USER` | — | Service account (one account for every service), or the operator with one account per service, for `audit setup`, `service install` and `./install.sh` run as root; see [Production mode](production-mode.md#production-mode-systemd) |
| `ELPIS_COMPTE_UNIQUE` | — | `1`: `service install` keeps one account for every service instead of one per service, and `./install.sh` (which passes it on) neither stops for nor moves a clone other accounts cannot reach ([operations.md](../operations/service-accounts.md#service-accounts)) |
| `ELPIS_DOSSIER_INSTALL` | `/opt/elpis` | Folder where the standard installation of `./install.sh` moves a clone the service accounts cannot reach: an absolute path outside the clone, absent or an empty folder, below folders (links followed) those accounts can pass through and not every account can write to |
| `ELPIS_COMPTES` | set in the units | Mode of the service accounts (`separes`, `unique`, `repli`), shown by the console and `./elpis doctor`; not to be set by hand |
| `ELPIS_GROUPE_DONNEES` | set in the units | With one account per service, `elpis-donnees`: the services create their shared files for this group; not to be set by hand |

## Secrets vault

Key of the secrets vault (AES-256-GCM), read by `main`, `admin` and `./elpis vault` the first time
a secret is encrypted or decrypted; restart the services after changing it. The first source found
wins; setup, backup and key change are in [operations.md](../operations/vault-key.md#secrets-vault-key).

| Variable | Default | Description |
|---|---|---|
| `ELPIS_VAULT_KEY` | — | The key itself: 32 bytes in canonical base64 (44 characters, as printed by `base64`) or 64 hexadecimal digits; a key made of one repeated byte is refused. An invalid value is an error, with no fallback |
| `ELPIS_VAULT_KEY_PATH` | `/etc/elpis/vault.key` | Key file, same format, created by `sudo ./elpis vault setup` (0440, root and the key group of the security journal). A path set here must exist: no fallback. Keys handed by systemd: set by the units of main and the console (`%d/vault.key`) |
| — | `user_db/.vault.key` | Fallback when neither is set and `/etc/elpis/vault.key` does not exist: created 0600 next to the database when the first secret is saved, and only while the vault is empty. It travels with the backups of `user_db/`, so `./elpis doctor` warns while it is in use |

- **Prefer the key file to `ELPIS_VAULT_KEY`.** A value in `.env` sits in a file of the repository
  that every unit reads. `main` and `admin` remove both variables from their environment as soon as
  they have read them, so no child process inherits them. The other units (`toolhost`, `browser`,
  `rag`, `qdrant`) unset them (`UnsetEnvironment=`) and cannot open the key files
  (`InaccessiblePaths=`), as do the processes started by `./elpis start`. Even so, `.env` still
  travels with copies of the folder.
- **A key file that exists but cannot be read** (permissions) or does not hold a valid key is an
  error. The vault never falls back to another key, since secrets encrypted with it could not be
  read later.
- **When secrets exist and no key is found** (the key file was deleted), saving a secret is
  refused (`secret_key_unavailable`) instead of creating a new fallback key, and `./elpis doctor`
  says so: restore the key.
- **`sudo ./elpis vault setup` and the permission check of `./elpis doctor` only handle
  `/etc/elpis/vault.key`.** With `ELPIS_VAULT_KEY_PATH`, create and protect the file yourself
  (0440, root and a group holding the service account alone, readable by no other unit). The
  doctor still reports what the core sees: key source, `kid`, secrets under another key.

The tokens of Git accounts and the secrets of routine webhooks are encrypted with this key. The
first start of `main` after the update moves the existing ones out of their plain columns
(migration `0027_vault_git`; admin, the tool host and the commands leave it to `main`); if no
usable key is available (a key file that cannot be read, or no key while secrets already exist),
the migration is not applied (error in the `main` log, nothing is lost), Git accounts show no
token and webhooks are ignored until the key is fixed and the services restarted. A token that the
vault refuses (an invalid host) stays where it was, unused, with a warning in the log: enter it
again in the Git account.

**Upgrade (migration `0028_vault_llm_images`).** At the first start of `main`, the
keys of the LLM connectors (encrypted with the Fernet key `APP_ENCRYPTION_KEY` /
`user_db/.encryption_key`, or stored in clear by old versions) and the image engine's key of
`config.json` move into the vault; the startup log lists them. Admin, the tool host and the
installer leave the migration to `main`, which holds the vault key. Without any key, the fallback
`user_db/.vault.key` is created only while the vault is still empty. If the vault key is
unavailable (unreadable, or missing while secrets exist), the migration fails, is logged as an
error and is retried at the next start (`./elpis doctor` lists it as pending); nothing is lost
meanwhile. A key that the current Fernet key cannot
decrypt is kept and reported, never dropped, and does not hold back the others: enter it again, or
restore the former encryption key and restart, and `main` moves it at startup. Without any Fernet
key, none is created: the Fernet keys wait as they are for a start with the key. The secrets
created by the migration are listed in the startup log and written to the security journal
(`vault.secret.created`), then `main` compacts the database once. Once the vault holds the image
engine key, it is also removed from `config.json.bak`. **After the upgrade, rotate the provider keys** (LLM connectors,
image engine): earlier backups of the database and of `config.json` still hold them, encrypted
with the old Fernet key. Downgrades are not supported: a key written again by an older version
is compared with the vault at the next start, and the vault value is kept.

## Local MCP server

**`mcp.json` manifest.** The default tool servers are
declared in `mcp.json` at the root (the `mcpServers` format of MCP clients +
an `x-elpis` block per entry: role, families, `default_on`, exported stdio
command; an old `opencode` block is ignored, any other unknown key is a schema error). Schema: `docs/schemas/mcp.schema.json`. Loader:
`packages/mcp/src/manifeste.ts`. Without a file, the manifest is synthesized from
the variables below (legacy behavior). With a file, `LOCAL_MCP_URL`,
`LOCAL_MCP_TOKEN` and `LOCAL_MCP_TOOL_FAMILIES` remain OVERRIDES. Admin console → Models & services → MCP tools →
"Default tools": state of the entries + Reload (`POST /api/admin/mcp/manifest/reload`,
no restart). Servers with `x-elpis.role: external` appear in the
MCP panel ("Declared" block, per-chat state `mf:<name>`).

**One server = one entry = one endpoint.** `mcp.json` declares ONE
entry per tool family, each with its endpoint: `elpis-git` →
`http://<host>:8765/mcp/git`. Removing the entry (or `"enabled": false`) removes its
tools from the chat, without touching any other list. The host serves all three
transports in parallel for each family:

| transport | endpoint |
|---|---|
| Streamable HTTP | `…:8765/mcp/<family>` |
| SSE | `…:8765/sse/<family>` (messages on `/messages/`) |
| stdio | `node apps/toolhost/dist/main.mjs --stdio --families <family>` |

Without a family segment, `/mcp` and `/sse` serve all registered
families. The app always reaches the host over the network: it never launches a
stdio subprocess, and a stopped host makes the tools unavailable (message
in the log; `./elpis doctor` flags it). The stdio command of a
`role: toolhost` entry (`x-elpis.fallback`, derived by default:
`<node> apps/toolhost/dist/main.mjs --stdio --families <its families>`, `"fallback": false`
to remove it) is used only for export to a third-party application. In stdio, the host
itself serves its native families, with no token or port: the client is a trusted
local process, the account is the `_meta.username` of each call (`guest`
without it), like `python -m toolhost --stdio`; no family served: refusal (code 2).
One entry per family, like `mcp.example.json`. The export flags in `omis` (and the console
in its message) the entries without the requested transport; in SSE, it asks the host
(`/manifest`, service token and administrator envelope) which families
it serves and omits those it does not (silent host: nothing is removed). The account-bound families (`chart`, `memory`,
`skill`, `todo`) are `role: app` `type: inprocess` entries (no URL) served
by main itself: they write to the app's database and folders;
`/api/mcp-bridge/<family>` serves them directly and the tool host does not
register them. `./elpis configure`, `start` and `upgrade` remove the
`http://127.0.0.1:8766/...` URLs of the old `appmcp` service from an existing `mcp.json` (remote
URLs kept), and `./elpis doctor` flags those that remain. The host's origin and token live
in `toolHosts` (alias of `sandboxHosts`), with a `serve` block
(`host`/`port`/`transports`). `relay: true` (set by default, added to existing
`mcp.json` files by `./elpis configure`) makes main relay, even over
loopback, `/api/sandbox/*`, `/api/terminal/*`, `/ws/terminal*`, screenshots
(`/api/playwright/screenshot/*`) and frames (`/api/desktop/frame/*`) to
the host, with its token and the session's signed identity: main no longer serves
these routes itself. At sign-in, main also opens the account's file-history
session on the host (`POST /internal/file-history/session`, same
token and identity), where the editor and the assistant record their writes:
3 s wait at most; on failure, the sign-in goes through, a warning
is logged and the previous session continues. Loopback host stopped or
relay inactive: the session opens locally (same disk). Export ready to
paste into another application:
Admin console → Models & services → MCP tools → "Default tools" → Export, or
`GET /api/admin/mcp/manifest/export?transport=http|sse|stdio&with_token=1`, or
`GET /manifest?transport=…` on the host.

⚠ In stdio transport, standard output IS the JSON-RPC channel: every
service diagnostic goes to `stderr`.

**Personal tokens.** Each account creates its tokens in Settings ›
Secrets › Jetons MCP; only their SHA-256 fingerprint is kept (token shown once,
regenerable). Two types: `ept_` (tools: MCP relay and OpenAPI facade, checked families ∩
policy, expiry) and `evt_` (vision for a desktop automation, 12 h,
`/api/desktop/locate` only, created automatically, 20 at most per account,
hidden from the list). `mcp.tokens.*` policy, re-read live: `tools_enabled`
(true), `tools_families` (`fs,shell,git,desktop,browser,skill_run`),
`max_days` (90; 0 = no limit), `max_per_user` (20, valid tool tokens).
Revoking an account's sessions, resetting or changing
its password also revokes all its tokens and its OAuth apps;
the administrator sees and cuts these accesses from the account's page.

**OpenAPI facade.** The families of the shared service that have an
external access point (`fs`, `shell`, `git`, `desktop`, `browser`, `skill_run`)
are also served as
OpenAPI 3.1 under the app's origin: `GET /api/tools/<family>/openapi.json`
(generated from `tools/list`, 60 s cache) and `POST /api/tools/<family>/<tool>`.
Authentication by `ept_` tool token only; scope = the token's families ∩
`mcp.tokens.tools_families`; `mcp.tokens.tools_enabled: false` cuts the facade
(404). The call goes out with the SERVICE token and the identity of the token's
owner in the MCP `_meta`, with the tool's own timeout; at most 4
simultaneous calls per account and per worker (429). Code:
`apps/core/src/tools/openapi.ts`, `apps/core/src/tools/routes-openapi.ts`.

**MCP compliance.** The tool service follows the MCP
specification (revisions 2024-11-05 to 2025-11-25, streamable HTTP transport), verified by
a test bench that has the reference clients (official SDK and FastMCP) talk to the
relay: `initialize` for each version (Elpis version in `serverInfo`,
`tools.listChanged: false` — no list notification is emitted),
paginated `tools/list` (`nextCursor`, `LOCAL_MCP_LIST_PAGE_SIZE`, 100 by default,
enough to hold a family endpoint on one page), named, titled,
annotated tools (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`),
`inputSchema`/`outputSchema` in JSON Schema, `structuredContent` conforming to
`outputSchema`. A tool failure — invalid arguments included — is an `isError`
result; an unknown tool, a disabled tool, or one outside the client's families is a JSON-RPC
error `-32602` (same response in all three cases). Transport: the public relay
`/api/mcp-bridge[/<family>]` serves only streamable HTTP, rejects an unknown
`MCP-Protocol-Version` (400) and checks `Origin` (403) like the tool
service: a missing header (native clients) passes, otherwise the origin must appear
in `mcp.allowed_origins` (re-read live, `scheme://host:*` pattern accepted),
`app.cors_origins` or `LOCAL_MCP_ALLOWED_ORIGINS` (never inferred from the `Host`
header, relay included). The relay never forwards the client's token: it verifies it
(`apps/core/src/relay/routes.ts`) then presents the service with a
`dlg_…` DELEGATION token (`packages/mcp/src/delegation.ts`) — an HMAC envelope
signed with the service token, with audience `elpis-mcp`, valid ±60 s, carrying
the account, the client type and its families. The service derives from it the restrictions
the client's token would have had, never the app's trust; a service that
does not know `dlg_` rejects it (401). A personal token presented directly to the
service (local client on the loopback) is still accepted.

**OAuth 2.1 authorization for MCP clients.** Elpis is its own authorization
server (MCP "Authorization" specification 2025-11-25):
`/.well-known/oauth-protected-resource[/api/mcp-bridge[/<family>]]` (RFC 9728:
the advertised resource is the one of the requested path, `<origin>/api/mcp-bridge`
or `<origin>/api/mcp-bridge/<family>` — a token obtained for a family is
bound to it; scopes `tools` and `tools:<family>`), `/.well-known/oauth-authorization-server` (RFC 8414),
`/oauth/register` (RFC 7591, redirects limited to `http://127.0.0.1|localhost|[::1]`
and `https://`), `/oauth/authorize` (Elpis session then consent screen,
code + PKCE S256 mandatory, RFC 8707 `resource` mandatory), `/oauth/token`
(code or refresh with rotation), `/oauth/revoke` (RFC 7009). Clients
described by an https document (CIMD) are accepted when the document is
reachable (shared SSRF guard, connection to the verified address, document fetched
only for a signed-in account). As long as a self-registered client
has been authorized by no one, a request in error is shown in place,
with no redirect to its return address. The relay answers `401` with
`WWW-Authenticate: Bearer resource_metadata="…"` (and `scope="tools:<family>"` on
a family access point), and `403 insufficient_scope` for a family not
granted. Opaque tokens stored as SHA-256 fingerprints (`eoa_` access, `eor_`
refresh; a replayed refresh or code revokes the whole
authorization), tables from migration 0023, families always bounded by
`mcp.tokens.tools_enabled` / `tools_families`. `mcp.oauth.*` policy, re-read
live: `enabled` (true), `dcr_enabled` (true), `access_ttl_s` (3600),
`refresh_days` (30, bounded by `mcp.tokens.max_days`). Admin console › MCP tools:
settings and registered clients (deletion); Settings › Access tokens:
apps authorized by the account (removal).

**Execution policy and live events.** Each tool
carries ``meta.policy`` (``timeout_s``, ``serial``, ``replay_safe``, ``prune``,
``deny_for``) via ``_toolkit.tool_kw_*(…, **policy)`` / ``with_policy``; the
harness reads it at connection (``_mcp_categories.tool_policy``) and uses
the old by-name lists only as a fallback (external server, empty registry). The
live terminal travels as **structured** MCP notifications
(``ctx.log(…, logger_name="elpis.shell", extra={"kind": "shell_output", …})``,
correlated by ``log_token``/``call_id`` in ``extra``); the JSON sentinel
``__shell_output__`` is only a fallback now. A **heartbeat**
(``extra.kind: heartbeat``, every ``ELPIS_TOOL_HEARTBEAT_S`` s, default 15,
0 = off) keeps the HTTP stream of a long ``tools/call`` alive (shell, skill
scripts, ``pw_wait``, ``desktop_wait``); the client consumes it without an event.
``skill_run_script`` streams its output like ``execute_shell``.

**Relocatable tool host.** The tool host (``apps/toolhost``, Node bundle
``apps/toolhost/dist/main.mjs``) = the MCP service + the sandbox API (``/api/sandbox/*``, git, lifecycle, snapshots),
the terminal (``/api/terminal/*``, ``/ws/terminal*``) and the assets (screenshots,
frames) on ONE port, behind the service token and a signed identity
envelope (``X-Elpis-Identity``, ``packages/security/src/identite.ts``). Local mode:
``./elpis start`` launches it on loopback, the app serves its routers directly
(no relay). Remote mode: ``mcp.json › sandboxHosts.<id>.url`` off loopback
(or ``relay: true``) → the core relay (``apps/core/src/relay/``) relays these
paths as they are to the host (HTTP + WebSocket), builds the envelope from the
session (never from a browser header), pushes the skills mirror
(``POST /api/sandbox/skills-mirror``), brings back screenshots/frames for vision and
opens the file-history session at sign-in (``POST /internal/file-history/session``).
With a ``toolhost.json`` (remote host), the host does not open ``app.db``: identity by envelope/``_meta``
(``IdentityCapture``), ``/api/internal/*`` callbacks (introspection of ``ept_``
tokens, identity, git credentials; for the ``desktop`` family served by the TS host:
automation-finished notification and anchor memory, account taken from
the signed identity envelope) with the service token, LOCAL database
(``toolhost.json › db_path``) for its terminal sessions and the AX memory. The site
passwords of that memory are encrypted there with the host's master key, the only reader:
``APP_ENCRYPTION_KEY``, ``app.encryption_key``, otherwise ``.encryption_key`` created next to
its database on the first save (back it up with the database). Without a key the password is
not kept and the session still opens; with a lost or changed key it must be given again.
Rows saved before this version are not converted: those keyed by a bare site (without a scheme)
are never read again but keep their password in clear until the site is deleted from the AX memory.
ACCOUNT-bound families (``memory``, ``todo``, ``chart``, ``skill`` = library)
= ``role: app`` manifest entries, served by main, never by a remote
host (they write to its database); ``skill_run``
(execution in the sandbox) stays on the host. Deployment:
``deploy/toolhost/`` (``install_toolhost.sh``, ``toolhost.example.json``,
``elpis-toolhost.service``,
``Caddyfile.toolhost``), schema
``docs/schemas/toolhost.schema.json``. ``toolhost.json › bind.host`` is
``127.0.0.1`` in the example: the app reaches the host through ``Caddyfile.toolhost``
(TLS, ``reverse_proxy 127.0.0.1:8765``). Without this front end, ``0.0.0.0`` (or the private
IP) is needed, with the port filtered to the Elpis host. ``app.memory_dir`` / ``APP_MEMORY_DIR``:
root of the memory store (default: ``user_db/memoire``; with one account per service, refused inside the sandbox root). **Upgrade**: the tool
host, local or remote, is upgraded with the core (like the browser service):
it strips the invisible joiner (U+2060) that the core slips into the turn markers of
results, from the arguments of the tools it serves (``identity: "meta"``), which the core sends
it exactly as the model wrote them; an older host would write this joiner into
files, commands and pages.

**TypeScript tool host.** The ``toolhost`` service of
``./elpis`` (unit ``elpis-toolhost``) is the Node bundle ``apps/toolhost/dist/main.mjs``;
it reads ``toolhost.json`` and the ``LOCAL_MCP_*`` / ``TOOLHOST_*`` variables (schema
checked at startup, deviations logged, never blocking) and, after a ``SIGHUP``,
stops cleanly then exits with 75 to be restarted, like the core. It serves
itself the families of ``families`` ported to TypeScript (``browser``,
``desktop``, ``fs``, ``git``, ``office``, ``shell``, ``skill_run``): ``/mcp/<family>`` and ``/sse/<family>`` of these families, same
tokens, scope and delegation; ``/health`` and ``/manifest`` aggregate them. To not
serve a family, remove it from ``families``. The old ``familles_natives`` key is
ignored with a warning (elpis-tools no longer exists); ``./elpis doctor`` shows
the families served (``main.mjs --familles-natives``).
Native ``office`` family: the host launches a shared Python worker (``python -m elpis_office``
from ``services/office/``, restarted on the next call if it disappears) that builds Word and
PowerPoint documents in memory; sandbox files, history, the editor lock, charts
from the core's cache, LibreOffice (``office_preview``) and ECharts rendering are done by the host.
``ELPIS_OFFICE_PARALLELE`` bounds the worker's simultaneous calls (8 by default).
Native ``skill_run`` family: the account's skills are read from its protected store
(``skills.user_dir``, local host) or, failing that, from the mirror
``<sandbox_dir>/<account>/skills`` that the app pushes after every change (remote
host, and local host with one account per service, where only the tool host writes the sandbox root); an old store left on a remote host by the Python core takes precedence over the
mirror: delete it.
Native ``git`` family: the network (clone, fetch, pull, push) goes through the authenticating
relay, and a Git account's token is given only to the repository's exact host. The host asks the
core for it (``GET /api/internal/git/credential``) with the signed identity of the call (account,
conversation and sub-agent of the tool call): the core reads them from that envelope, never from
the query, applies the secret's policy for sub-agents and routine runs, takes the token out of the
secrets vault and writes ``vault.secret.used``. ``git_clone`` and ``git_submit`` only check that
a token exists (``GET /api/internal/git/credential/available``, not counted) before the network
operation reads it. ``git_submit`` pushes the agent branch then asks the core
for the PR (``POST /api/internal/git/pr``, account of the signed envelope), which resolves the
connector, keeps its ``api_base`` and calls the PR API: this API's token
never leaves the core. Core unreachable after the push: error
``pr_service_unavailable`` (branch pushed, PR to reopen). No agent tool takes a token
(``git_clone`` has no ``username``/``token`` and ``git_set_credential`` no longer exists): when a
repository needs credentials, the tool's error tells the model to ask the user to add a Git
account in Settings › Secrets › Git accounts. Only the editor's clone saves the credentials typed by the
user (``POST /api/internal/git/credential``, origin ``editeur``), into the vault; push and pull
use typed credentials without saving them. An old ``.git-credentials.json`` in the sandbox is
imported into the vault only for a host (port included) already registered by the account or by
an administrator (kept if a host is refused); the agent can write that file, so its tokens are
imported as unverified secrets (``meta.source`` ``sandbox-file``) that are never used until the
user verifies them in Settings › Secrets.
``TOOLHOST_APP_URL`` points to the local core (``http://127.0.0.1:8001``, set by
``./elpis`` unless a value is already in the environment): without the core URL, the
``/api/internal/*`` callbacks are inactive (``shell_job`` answers ``not_available_here``,
git credentials, PR, quota and notifications are ignored). An MCP request that no
native family takes answers 503 (``/sse`` is served only if ``sse`` is in
``bind.transports``). ``mcp_upstream`` and ``mcp_upstream_sse`` (or
``TOOLHOST_MCP_UPSTREAM[_SSE]``), which designated elpis-tools, are ignored with a
warning: the ``tools`` service no longer exists, and ``./elpis service install`` and
``install_toolhost.sh`` remove its unit. The core opens one MCP connection per
family (``/mcp/<family>``) to a multi-family ``toolhost`` entry and
merges their tools in canonical order; a dropped family is reopened alone,
and an unreachable family is removed without depriving the others and listed again 15 s later.
The old Python host (``python -m toolhost``) no longer exists since 0.1.0:
``ELPIS_TOOLHOST=python`` in ``.env`` is ignored (``./elpis doctor`` flags it).
**Build**: ``npm run build`` (core and host); node-pty, which has no prebuilt Linux
binary, is compiled by ``npm ci`` (build-essential, python3: apt group
``construction-hote``); the offline package from ``make_release.sh`` contains the
host bundle for its architecture (``toolhost/``). ``./elpis doctor`` checks
the bundle (``main.mjs --empreinte``, ``--natif``) and the import of the Office engine.

**Several tool hosts.** ``mcp.json › sandboxHosts`` can
declare N hosts; ``placement.strategy`` = ``single`` (everyone on
``placement.host``) or ``by_user`` (table ``sandbox_placements``: an account is
assigned on first use to the least loaded host, then stays there —
sandbox, terminal and tools on the same host). Admin console → Sandbox →
"Tool hosts": health of each host (``/health``), assigned accounts,
reassignment and MIGRATION of an account (``/api/sandbox/export`` of the old
host → ``/api/sandbox/import`` on the new one → reassignment; a snapshot
of the replaced ``/work`` is taken first, and the import is refused if one cannot
be taken). Routes:
``GET /api/admin/toolhosts``, ``POST /api/admin/toolhosts/placements/{uid}``
(``{host_id}``), ``…/migrate``, ``DELETE …``. Adding a host = one
``sandboxHosts`` entry in ``mcp.json`` + ``toolhost.json`` on the machine.
Deleting an account (``DELETE /api/admin/users/{id}``, with or without ``?delete_sandbox=true``) renames
the sandbox of a remote host out of reach of account names through that host's internal routes
``POST /api/internal/sandbox/set-aside``, ``…/restore`` (the deletion failed) and, with the sandbox,
``…/discard`` (signed envelope, never relayed), all given the same timestamp by the console. The sandbox of
this machine is renamed by the console, which never runs Docker: the tool host of this machine removes its
container (``POST /api/internal/sandboxes/destroy``) and empties its /work when the console has no right to
(``POST /api/internal/sandbox/purge-work``, same timestamp). An enforced network profile destroys the
container on the account's host.
Cleanup of this machine's own sandbox folder only ever goes to a tool host declared on loopback with a service token, never to a remote one.
Every account deletion also calls ``POST /api/internal/account/purge`` on
each declared host that has a URL and a service token (same signed envelope), before the account is deleted: the site credentials in the account's AX memory
are removed from the host's database. A host that is unreachable or fails refuses the deletion
(it is named in the log): fix it, or remove it from the manifest, then retry. See
[operations.md](../operations/deleted-accounts.md#deleted-accounts-and-their-sandbox-folder).


| Variable | Default | Description |
|---|---|---|
| `MCP_TOOLS_CACHE_TTL_SEC` | `360` | TTL of the `list_tools` cache |
| `MCP_SERVERS_DIR` | `../mcp_custom_servers` | Uploaded servers |
| `LOCAL_MCP_URL` | derived (`http://127.0.0.1:8765/mcp`) | Tool host address (`…/mcp` = streamable HTTP, `…/sse` = SSE); the app never launches it as a subprocess |
| `LOCAL_MCP_HOST` / `LOCAL_MCP_PORT` / `LOCAL_MCP_TRANSPORT` | `127.0.0.1` / `8765` / `sse` | Used **by** the server in service mode (`./elpis start`: `streamable-http`) |

| `LOCAL_MCP_TOKEN` | — | App **service** token (Bearer, **verified** on the server side over SSE/HTTP); `./elpis configure` generates it in `user_db/.local_mcp_token` |
| `LOCAL_MCP_CLIENT_TOKENS` | — | Tokens of **external clients** configured by hand, each tied to an account: `tok1:alice,tok2:bob` (all families) |
| `LOCAL_MCP_TOOL_FAMILIES` | `all` | Registered families: `fs,shell,git` or `all,-desktop,-browser` |
| `MCP_TOOL_MAX_CONCURRENT` | `48` | Simultaneous tool calls on the service, all accounts combined (`0` = no cap) |
| `MCP_TOOL_MAX_CONCURRENT_PER_USER` | `12` | Simultaneous calls of a single account (`0` = no cap); a call with no identity counts only in the total |
| `MCP_TOOL_QUEUE_WAIT_S` | `30` | Maximum wait for a slot; beyond it (or with a full queue: twice the total cap, and no more waiting calls per account than its cap) the tool answers with an error the model can read. Short on purpose: a call abandoned by the app (Stop) but still queued would run in its place |
| `MCP_TOOL_THREADS` | `64` | Service threads for synchronous tools and its HTTP routes (anyio default: 40); keep 8 more threads than `MCP_TOOL_MAX_CONCURRENT` |
| `LOCAL_MCP_LIST_PAGE_SIZE` | `100` | Tools per `tools/list` page (pagination by `cursor`) |
| `LOCAL_MCP_ALLOWED_ORIGINS` | *(empty)* | Browser origins allowed in addition to `mcp.allowed_origins` and `app.cors_origins` (comma-separated, `scheme://host:*` accepted) |
| `TOOL_TEXT_BUDGET` | `6000` | Tool output budget (characters of a text) |

> **MCP auth.** As soon as a token is configured, the shared service
> requires `Authorization: Bearer …` (FastMCP `StaticTokenVerifier`). The service
> token lets the `meta` (username/chat_id) be authoritative; a client token
> imposes the identity of the account tied to it. **With no token at all, the server
> refuses to bind off loopback.** External clients use the URL `…/mcp` with
> that Bearer header.

## Satellite services

| Variable | Default | Description |
|---|---|---|
| `PW_STATE_MAX_AGE_D` | `30` | Days the browser service of a sandbox keeps a saved browser state (`save_state`) after it is saved or attached, even if it is in use; `0` = never deleted. Read in the service's environment, which the tool host does not fill from `.env`: the default applies |
| `PW_ARTIFACT_MAX_AGE_H` | `24` | Hours the browser service of a sandbox keeps HAR files, videos and traces (downloads in `/work/downloads` are never deleted); `0` = never deleted. Same environment as above |
| `PLAYWRIGHT_TIMEOUT` / `PLAYWRIGHT_VISION` | `10` (s) / `false` | Playwright options |
| `APP_VISION_ENDPOINT_URL` / `APP_VISION_FORMAT` / `APP_VISION_MODEL` | — / `omniparser` / — | Visual annotation endpoint |
| `APP_VISION_PASSES` / `APP_VISION_TIMEOUT_SEC` / `APP_VISION_PROMPT` | `2` (1-3) / `30` (5-300) / — | Passes, timeout, annotation prompt |
| `APP_DESKTOP_*` | see `config.py` | Control agents: timeouts, observation scope, capture format, caps |
| `DESKTOP_AGENT_TOKEN` | — | Token sent to desktop agents (`Authorization: Bearer`) when the machine has no `agent_token` of its own (`desktop.targets[].agent_token`, Admin console › Vision & machines, reloaded live). On the controlled machine: `DESKTOP_AGENT_TOKEN` or `agent_token.txt`, generated by the agent installation; with no token or file, the agent generates `agent_token.txt` at startup and writes the token in its log; `DESKTOP_AGENT_INSECURE=1` makes it start without a token. Administrators can see the token in the console (field masked at input only) |

## Resilience and locks

| Variable | Default | Description |
|---|---|---|
| `LLM_BREAKER` | `1` | LLM circuit breaker (`0` = disabled) |
| `LLM_BREAKER_FAILS` | `5` | Consecutive transport failures before opening |
| `LLM_BREAKER_COOLDOWN_S` | `15` | Fail-fast duration |
| `SKILLS_FILELOCK` | `1` | Cross-process file lock (`elpis.verrou.v1.1`) for skill writes |
| `ROUTINES_PER_USER_CAP` | `5` | Simultaneous runs per user |
| `ROUTINES_RUN_MAX_ATTEMPTS` / `_RETRY_BACKOFF_S` | `2` / `3.0` | Bounded retry of a run |
| `PTY_MAX_PER_USER` | derived | Terminals per user |
