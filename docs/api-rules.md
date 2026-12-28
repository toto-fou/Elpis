# API rules the contracts do not say

The routes, their bodies and their answers are the Zod contracts in
`packages/contracts/src/rest/*` (one file per area, the routes of each domain listed in `rest/routes/`, assembled by `registre.ts`); the
NDJSON stream events are `packages/contracts/src/stream-events.gen.ts`; the order of
events of a turn is [apps/core/src/turn/README.md](../apps/core/src/turn/README.md).
This page keeps only the behaviors a reader of the contracts could not guess.
CSRF, sessions and security headers: [Cross-cutting security](architecture.md#cross-cutting-security).

## Conventions

- All routes require a valid session, except `/api/login-lite`,
  `/api/public-config`, `/api/health`, the CLI distribution routes
  (public, LAN use) and `/api/webhooks/*` (authenticated by secret).
- The frontend manages the cookie automatically (`credentials: include`).

## Errors

- A body that cannot be read as JSON (invalid JSON, `NaN`, `Infinity`, not
  UTF-8) answers `400` with `{"detail": "Corps JSON invalide."}`, on every
  route: no route reads it as an empty body any more.
- A field of the wrong type or missing, or a body that is not an object,
  answers `422` with `{"detail": [{"type", "loc", "msg", "input"}]}`; the
  message is in French, `loc` names the field, the value sent is never echoed
  (`input` is `null`). Nothing is converted silently (`"oui"`, `1` for true,
  `" LAN "`).
- Numbers in a path or query parameter are plain ASCII digits (`+5`, `5.0`,
  `1_000` are refused).
- An unknown address, or one with a trailing slash, answers `404`: there is no
  `405` and no `307` redirect.
- Some areas keep their own error shape, such as the vault routes
  (`{detail, code}`).

## Authentication

Attempts are throttled per (username, IP address) and, more broadly, per IP
address, in the memory of each process: repeated failures are answered more
slowly, then with `429` and `Retry-After`. A successful login resets the
(username, IP address) pair. No account is ever locked for every address.

Single sign-on: [sso-oidc.md](sso-oidc.md). A logout may carry `logout_url` when the provider
that opened the session also wants its own session ended; a back-channel logout token closes only
that provider's sessions.

## Conversations

**Cap on active conversations** — `app.max_recent_chats` (default `100`,
admin field "Recent chats", overridable with `APP_MAX_RECENT_CHATS`).
`archiveChatsBeyondCap` (`apps/core/src/chat/stockage.ts`) **archives** the
conversations beyond it, those used longest ago first, on every creation,
restore and end of turn; nothing is deleted. A conversation counts as used when
a turn is saved in it or when it is restored. A conversation of a project is
never counted, and one with a running background job stays active. The value is
re-read live (`maxRecentChats()`, `packages/config/src/live.ts`, same pattern as
`featureEnabled`): an admin change applies without a restart. It also bounds the
results of a search, 50 at least. Archives have no limit: the database grows with
them until their owner deletes them.

## Chat stream

`POST /api/chat-saved-stream3` answers in NDJSON. Roles accepted in `messages`: `user`,
`assistant`, `system`, `tool`, `notice` (`CLIENT_ROLES`, `apps/core/src/turn/historique.ts`).
`model` and `connector_id` are an atomic pair. `resumable` marks a run whose events are journaled
and whose disconnect is a **detach**.

A turn replaces the stored thread by its `messages`. Two optional fields protect a chat open in several places:

- `run_id`: 16 hexadecimal digits drawn by the client, the same for every attempt to send the turn. The question
  and its answer carry it in their `run_ids`, as `chat-<run_id>`;
- `known_runs`: `{"chat-<run_id>": true}` for each answer the client has to its end, `false` for a question
  whose answer it does not have.

A turn that would erase a question or an answer the client has not read is refused with 409 `chat_changed`, before
anything is written: read the chat again, then send the message again. Without `known_runs`, only a `run_id` that
has already served is refused.

> **Read-only** (`/plan`) is deliberately NOT a request field: it is
> re-read from the database (`meta_json["plan_mode"]`) by turn preparation
> (`prepareTurn`) and never received from the client. A tab left open must not
> be able to regain the write tools by sending a stale state. The only
> client-side input is the body of `POST /api/saved/chats/new` (mode
> **armed** on an empty chat, sealed at creation — the `sendMessage` preflight
> is fail-CLOSED: no chat created ⇒ no send). The system reminder comes from
> `apps/core/systems/PLAN_MODE.md` (hard-coded fallback if absent).
>
> The mode is **ONE-SHOT**: once the plan is delivered, the server itself clears
> `meta_json["plan_mode"]` at the end of a successful turn (`planModeShouldEnd`,
> `apps/core/src/turn/persistance.ts`) and signals the frontend with
> `plan_mode_done` in the `final` event. A
> **truncation** (token cap / tool limit) does NOT clear it: "Continue"
> must resume IN plan mode. Cancellation, error, failed persist: the
> mode stays set.
>
> The **`notice`** role is an INTERFACE marker ("conversation compacted")
> that must travel through the client round trip to stay in the thread, but
> **never** reaches the model (`expandHistoryForLlm`,
> `apps/core/src/turn/historique.ts`, excludes it; an unknown role gives a 400
> on the template side). A corollary not to forget: the history can end
> with a notice — so the "Continue" merge goes through `splitForContinue`,
> not through the last message.

Other rules: `POST /api/chat/compress` (without an ID) is obsolete and has no effect;
`GET /api/chat/{id}/generation-status` counts a closed journal (`final` emitted) as "finished"
even if the turn still holds the lock; `session_expired` can arrive during a stream.

## Background runs and display resume

Leaving a conversation that is generating **stops reading** its stream; the run
continues server-side (`resumable` ⇒ detach) and journals its events
in `apps/core/src/turn/journal-run.ts`:

```
<RUNTIME_DIR>/chat_runs/u<uid>-<sha(chat)>/current.json    pointer (run_id, base_count, user_message, engine_key…)
<RUNTIME_DIR>/chat_runs/u<uid>-<sha(chat)>/<run_id>.jsonl  {"s": n, "e": {…}} — merged tokens
<RUNTIME_DIR>/chat_runs/u<uid>-<sha(chat)>/<run_id>.end    end marker
```

A single writer (the turn, 100 ms batches that never block); every
read starts from disk, including after a restart. Cap `llm.run_journal_max_mb` (64 MB, then only
structural events), retention 10 min after the end (24 h for an
orphan), root refused if it is not private to the account. Returning to the
conversation (`loadChat`), reloading the page or opening the chat on another
device **replays** the journal into a fresh bubble then follows the live stream, with
the same `handleStreamEvent` as sending: tool steps, subagents, text
and the Stop button come back. During replay, no toasts and no opening of the
editor (the writes are already done). Fallback without a journal: polling
(`followRun`), now visible (bubble + Stop).

⚠ The old in-memory parking (`_bgStream`, `_saveBgPartial`) is gone: it
lost events that arrived while the destination chat was loading,
could write one chat's messages into another, and its partial save
(`PUT /save-messages`) made the run's final persistence fail (optimistic
conflict). `save-messages` is now ignored while a run holds the chat,
and a conflict caused by a mere rename is recovered (`_persist_turn`).

## Multiple inference servers

`apps/core/src/llm/moteurs.ts` — `EngineRef` (`builtin` | `conn:<id>`): the
llama.cpp-specific calls (`/props`, `/tokenize`, `/apply-template`, `/slots`,
`/models`, `/models/load|unload|sse`, reasoning control, stream abort)
target the server of the **current target** (`currentEngine()`, derived from the
turn's target), with its authentication header; outside a chat turn,
the built-in one.
A provider that is not llama.cpp receives none of these probes. Per-model
caches are indexed by server (`EngineRef.cache_key`: key unchanged for the
built-in one, `conn:<id>|<model>` otherwise). Elpis queues no engine call:
llama.cpp, like vLLM and SGLang, manages its own concurrency; the router
inventory of each llama.cpp server tells the chat when a model is being
loaded (`apps/core/src/llm/scheduler/process.ts`).

⚠ Before: a turn aimed at a second server sent `/tokenize` and
`/props?model=` to the **built-in** server with the remote model's name — on a
llama.cpp router, naming a model loads it (autoload): two servers with the same
model names, and the built-in one loaded the homonymous model on every turn. The
maintainers' tests guard against this regression.

The chat route resolves the target **strictly**: connector deleted, disabled,
unreadable, of a cloud type that `llm.allowed_provider_types` does not open to
non-admin accounts (PERSONAL connectors) or refused by the access policy
⇒ `409 {code: engine_unavailable}`,
never a silent fallback to the built-in server.

**What carries the chosen server**: the chat (`connector_id` of the POST),
manual compaction (it reuses the chat's server), and **routines** via their `connector_id` column — validated
at save time (existence, activation, owner's access policy) and
set in the task context at run time, so it is followed by the probes
and the calls.

Access policies (`apps/core/src/llm/acces-moteurs.ts`): a 3 s per-process
cache, **plus** a shared fingerprint (mtime of a marker in the runtime
directory) touched on every policy write or group change —
main and admin reload on the next read instead of waiting for the TTL.

## User configuration

`PUT /api/settings` applies an **atomic merge** (`mergeUserSettings`
in a write transaction): a partial PUT never erases the other settings, and
there is no read-modify-write race. `sandbox_mode` and
`network_profile_id` are **removed from the payload** (they can only be changed through
`/api/sandbox/me`). `custom_agents` is validated by the **single source of truth**
`validateCustomAgents` (`apps/core/src/tools/builtin/task/roster.ts`).

Other rules: `assistant_name` is read-only (the application name, `app_info.name`); the
assistant's avatar is the application logo (`POST /api/settings/assistant-avatar` answers 403).

## Sandbox routes

- Uploads are chunked for large volumes (`upload_id` isolates each import's `.part`);
  `upload-precheck` refuses BEFORE sending when the import exceeds `app.sandbox_import_max_pct`
  (60%) of the capacity or of the remaining space.
- `GET /api/sandbox/serve/{path}` serves an active document with `CSP: sandbox`. The preview
  (`/api/sandbox/pv/{token}/{path}`) has an opaque origin and identity by token (1 h), `/x`
  references are rewritten to the `~r/d<folder>/` resolver.
- A server running in the sandbox is shown by `GET /webview?port&path` (session): a page of
  Elpis around a frame without an origin, so that the server's page reaches neither Elpis nor
  the session. The frame loads `/webview/<id>/…`: the random id (32 bytes) names one server for
  one session and ends with it, when its page is left, or after 10 minutes without a request that
  carries the session (the page around asks every minute). Only that frame and its page are
  answered; an unknown id, another account and another site get the same 404.
  The cookies of the server stay in Elpis, and each of its pages starts with a script
  (`apps/frontend/src/entries/webview-page.ts`) that sends its addresses under the view.
  Requests and WebSockets reach `localhost:<port>` of the account's container through a
  `CONNECT` tunnel of the tool host; no other machine can be named.
  `GET /api/sandbox/web-servers` lists the listening ports.
- Terminal: PTY served by the tool host (`apps/toolhost/src/terminal/`, node-pty), `umask 0022` (files 0644, directories 0755, like the agent and commands),
quota checked during execution (the PTY is killed if the quota blows up), reaper
for inactive sessions.

## MCP servers

- **Shared library** (`mcp_shared_servers`): public IDs `shared:<n>`,
  coexisting with personal IDs (`server_<timestamp>`) in the same panel. The
  prefix tells the chat route "resolve this one from the database". The secrets
  (auth, headers, variables) of a server, personal or shared, are one secret of the
  [secrets vault](secrets.md#secrets-vault) (`secret_id`) and **never** go back to the browser;
  `resolveConfig` and `resolvePersonal` (host-side) read and decrypt them at each turn to
  rebuild the full config.
- `settings.shared_mcp_visible` is a simple **display choice** (empty =
  nothing appears without an explicit action).
- ⚠ `settings.active_mcp_ids` is **legacy and ignored**: the toggles live
  in `chats.meta_json`.

## Routines and webhooks

The webhook secret is generated server-side, shown **only once**, and
stripped from all reads. Delivery dedup is stored in the database, with
TTL purge.

> The webhook applies a coarse per-IP rate limit
> (120 requests / 60 s, 429 beyond); a global bound is the front end's job.

## System events

SSE events emitted:

```
data: {"type": "log", "message": "12:00:00 - INFO - ...", "level": "INFO"}
data: {"type": "restart", "reason": "...", "started_at": 1700000000.0}
data: {"type": "cache_invalidated", "by": "alice"}
data: {"type": "worker_recycling"}
data: {"type": "code.event", ...}
```

> ⚠ In headless mode, the `events` loop may return an **empty** stream: do not
> conclude from this that the bus is broken.

## Administration

> All these endpoints require `is_admin`. Served exclusively by the admin
> process.

- The Prometheus export takes an admin session **or** the scrape token; usage series are
  exported over **three windows** (`window="1d|7d|30d"`): a collector cannot reconstruct
  30 days from a 24 h gauge.
- LLM access per user or group: `engine_keys` `null` = inherited / no rule, `["*"]` = all,
  otherwise `builtin` / `conn:<id>`; account > union of groups > all, admin = everything.
- `GET /api/admin/executors/status` also reports the tool hosts declared on other machines
  (`remote_toolhosts`) and the machine addresses refused by the host protection.
- Remote backup scheduling lives in main (`apps/core/src/ops/remote-backup.ts`).

## Help

`GET /api/help/readme` serves the user guide in the language of the page. `GET /api/help/media/{language}/{name}.webm` serves its clips (`docs/media/help/`) with byte ranges supported.
