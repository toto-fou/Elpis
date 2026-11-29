# Architecture

Elpis code map: the processes, the packages, where everything lives and the
invariants that hold it together. This document stays short and follows the code;
the detail (API, schemas, sequences, subsystems) is in
[docs/architecture.md](docs/architecture.md); where they differ, this file and
the code are authoritative. The history of the core rules (agent loop, chat
flow) is in the git history.

## Overview

Elpis is a self-hosted **multi-process** application: the TypeScript core
(Node, Fastify) serves the interface and orchestrates the LLM, a tool host
runs the MCP tools, each user has their own Docker container (where the
browser also runs), and satellite services (RAG, screen control, voice) are
optional and linked by HTTP.

| Process | Port | Entry | Role |
|---|---|---|---|
| **main** | 8001 | `apps/core/dist/main.mjs` (Node, `APP_MODE=main`) | chat, editor, sandbox, routines, static files; one process |
| **admin** | 8002 | `apps/core/dist/main.mjs` (Node, `APP_MODE=admin`) | admin console and `/api/admin/*`; one process |
| **toolhost** | 8765 | `apps/toolhost/dist/main.mjs` (Node) | MCP tool host (streamable HTTP `/mcp[/<family>]`, SSE), sandbox and terminal API; its own database `user_db/toolhost.db`; serves its tool families itself, including Office (Python worker `services/office/`) |
| **rag_app** | 8000 (loopback) | `rag_app/start.sh` | RAG extractor (FastAPI, stateless): text, pages, localization, OCR; the RAG itself (collections, permissions, indexing, search) is in the core, with Qdrant :6333 |
| **browser-service** | — (Unix socket in each sandbox) | `services/browser/src/main.ts` (bundle `dist/main.mjs`) | driven browser (Node + Playwright), started by the tool host inside each account's sandbox — optional |
| **desktop-agent** | 8765 (on the controlled machine) | `desktop-agent/` | Windows (pywinauto) / Linux (AT-SPI) screen control — optional |
| **llama-server** | 8080 | llama.cpp, outside the repository | local inference; or any OpenAI-compatible engine, or a remote provider |
| **Caddy** | 443 / 8443 | `deploy/caddy/` | HTTPS front end — optional |

`./elpis start` launches qdrant, rag, toolhost, main and admin (the browser
starts in each sandbox when its account first uses it);
`sudo ./elpis service install` turns them into systemd services (`elpis.target`).

## The path of a message

A chat turn, from the request to the last event:

1. **Entry.** The interface sends `POST /api/chat-saved-stream3`
   (`apps/core/src/chat/routes.ts`). Admission (`apps/core/src/turn/ouverture.ts`,
   `admission.ts`) authenticates, then refuses if a compaction or a
   generation is already running on this conversation (409) or if the account has too
   many runs in progress (429). Preparation (`turn/preparation.ts`) then decides
   the whole turn: target, tools, history, compaction, title.
2. **Target.** `apps/core/src/llm/cible.ts` resolves the engine: the built-in
   `llama-server` by default, or a connector (enabled, readable key, allowed
   provider). MCP server addresses are resolved on the server side,
   never taken from the client.
3. **Lock and stream.** An in-memory presence lock per conversation
   (main is a single process, `turn/etat.ts`); the route takes it, the turn
   claims it. The response is an NDJSON stream (`turn/execution.ts`) pumped by
   `turn/evenements.ts`, tokens batched every 25 ms. The order of
   events and the stream invariants are written in
   [apps/core/src/turn/README.md](apps/core/src/turn/README.md).
4. **Scheduling.** For a llama.cpp target, `apps/core/src/llm/scheduler/`
   applies model exclusivity, slots and the circuit breaker.
5. **Loop.** A single path, with tools: the orchestrator
   (`apps/core/src/loop/orchestrateur.ts`) collects the tools from the MCP
   pool and assembles the system head, then, at each iteration, an LLM turn
   (`loop/tour-llm.ts`): compaction gate, periodic pruning,
   fitting to the context, model call (native Anthropic or OpenAI-compatible).
   Then the execution of the batch of tool calls, the same for native calls
   and calls written in text (`loop/dispatch-outils.ts`,
   `execution-outils.ts`): mutating tools one by one, the others in
   bounded parallel, results returned in order; traits of each tool in
   `apps/core/src/tools/traits.ts`. The final answer, the synthesis on limit and
   the error exit are in `loop/sortie.ts`.
6. **Tools.** The MCP pool (`apps/core/src/tools/mcp/clients.ts`) reaches the
   **tool host** (`apps/toolhost`, :8765, a required service: the core never
   launches it itself); the account's identity travels in `_meta`. The
   account-bound families (memory, tasks, skills, charts) are served
   in-process by main (`tools/mcp/en-processus.ts`).
7. **Execution.** Shell commands run in the user's container
   (`docker exec`, privileges lowered to UID 10001). File tools, the editor and Git
   go through that container's agent
   (`services/sandbox-agent/`, client `apps/toolhost/src/files/`), under the same
   UID; network Git operations launched by Elpis go through the host's
   authenticating relay (`apps/toolhost/src/files/relais-git.ts`).
8. **End of turn.** The turn is recorded (`turn/persistance.ts` then
   `apps/core/src/chat/stockage.ts`, optimistic check on `updated_at`: a
   conflict is reported, nothing is overwritten), then the `kv_cache` and
   `final` events go out. Consumption goes into `usage_events`, tool calls
   into `tool_call_metrics`, counters into `metric_events`.
9. **Stop and resume.** `POST /api/chat/cancel`
   (`apps/core/src/chat/routes-controle.ts`) stops the turn through its
   AbortSignal. If the browser disconnects, the run continues detached
   (as soon as a tool has run, or if resume is enabled) or stops
   after recording the partial output; you rejoin it through `GET /api/chat/{id}/run/events`,
   even after a restart (`turn/journal-run.ts`).

## Code map

### `apps/core/` — the TypeScript core

- `src/main.ts` (process, signals), `composition.ts` (assembly),
  `routes*.ts` per feature folder (HTTP routes by family, mounted according to `APP_MODE`; list in
  `modules.ts`).
- **Chat**: `turn/` (admission, preparation, execution, NDJSON pump,
  persistence, a turn's history), `loop/` (agent loop: tool
  dispatch, calls written in text, stream tags, result contract),
  `chat/` (storage, prompts, templates).
- **LLM**: `llm/` (providers, per-request target, parameters, health,
  capabilities, `scheduler/`), `context/` (budget, pruning, assembly,
  compression).
- **Tools**: `tools/` (catalog, categories, MCP, OpenAPI, built-in
  tools), `relay/` (to the tool host), `memory/`, `skills/`,
  `charts/`, `images/`, `rag/`, `voice/`.
- **Operations**: `admin/` (console), `ops/`
  (backups, database switchover, maintenance, restart), `observability/`,
  `events/`, `routines/`, `executions/`, `notifications/`, `web/`
  (pages, static files).
- `packages/`: packages shared with the tool host (`contracts` for the stream
  events, `db` for the schema and engines, `http` for the Fastify
  base, `auth`, `securite`, `config`, `mcp`, `outils-mcp`, `navigateur`,
  `bureau`, `fichiers`, `images`, `skills`, `verrous`, `bac`, `commun`).
- `apps/toolhost/`: TS tool host (native families, including Office and its
  Python worker `mcp/office/`, sandbox, terminal).

### `services/office/` — the Office engine

- `elpis_office/`: standalone Python package (python-docx, python-pptx, lxml,
  Pillow, pydantic, markdown-it-py) that carries the seven Word and PowerPoint tools (`word.py`,
  `powerpoint.py`, `_docx/`, `_pptx/`, `_chart/`, ECharts rendering `echarts_ssr.mts`).
  It sees the world only through the `Env` (`commun.py`) that the host plugs into it:
  file reading and writing, charts, PDF conversion.
- `canal.py` and `__main__.py`: the worker (`python -m elpis_office`), launched by
  `apps/toolhost/src/mcp/office/worker.ts`; JSON frames and binary body on
  stdin (calls) and descriptor 3 (responses), stdout and stderr to the log,
  several calls in parallel, callbacks to the host.
- `requirements.txt`: its dependencies, included by `requirements.txt`.

### `services/sandbox-agent/` — the container agent

`server.py`, Python standard library only: mounted read-only in each sandbox
container (`/opt/elpis/agent`) and started on demand by the host
(`apps/toolhost/src/files/`).

### `apps/frontend/` — the interface

- npm workspace `@elpis/web` (TypeScript, Vue 3.5, Vite): `npm run build:web`
  writes `apps/frontend/dist/`; two entries `src/entries/main.ts` (application) and
  `admin.ts` (console), placed in `index.html` and `admin.html` by
  `<!-- @entree … -->` (manifest read by `apps/core/src/web/pages.ts`).
- `src/platform/` (HTTP client, `ApiResult`, NDJSON reader),
  `src/features/<domain>/` (typed logic: auth, chat, editor, terminal,
  admin, reglages, routines, studio, images, voix, mascotte, skills),
  `src/components/<domain>/` (SFCs), `src/utils/`, `src/models/`; network
  contracts validated by `@elpis/contracts` (Zod). Console: registry
  `features/admin/registre.ts`, Ctrl+K index = Vite virtual module `virtual:admin-fields`
  (built from the pages by `apps/frontend/champs-admin.mts`, nothing committed).
- Roots `src/components/root/{App,AppConsole}.vue` on `src/app/root/`
  (shared state, session, module mounting, keyboard, notifications);
  `index.html` and `admin.html` are shells. The build embeds the Vue
  runtime without a template compiler; the pages carry a strict CSP
  (`security.csp`).
- `css/style.css` (ordered `@import` list of the area files `css/<area>.css`: tokens, bridge, rail, console…; the
  import order is the cascade), `css/style.tailwind.css` (**generated**),
  `css/skins/` (bundled skins and their registry `skins.json`); `vendor/`:
  Phosphor and the generator's Tailwind compiler; the other libraries
  (Vue, Monaco, xterm, ECharts, Chart.js, Marked, highlight.js, Mermaid,
  DOMPurify, Zod) are npm packages at pinned versions.

### Services and deployment

- `apps/toolhost/`: tool host deployable on its own (MCP, sandbox, terminal;
  `deploy/toolhost/` for a remote machine), token
  `user_db/.local_mcp_token` + signed identity header.
- `rag_app/`: RAG extractor, called by `apps/core/src/rag/`.
- `services/browser/`, `desktop-agent/`: see the process table.
- `deploy/`: Caddy, sandbox image (`docker/sandbox/` then `docker/sandbox-browser/`, `elpis/sandbox:1.8.0`),
  Qdrant, remote toolhost, voice (whisper.cpp :8090, Piper :8091),
  configuration wizard (`configure.py`, `wizard.py`, `tui.py`).
- `install.sh`, `elpis` (operations CLI), `make_release.sh` (offline
  package), `tools/generate_tailwind_css.mts`.
- `apps/core/systems/` (prompts, in English), `apps/core/skills/` (shipped skills),
  both read-only for the services.

### Runtime data (outside the repository)

`config.json` (root), `user_db/` (SQLite database, session secret, tokens,
database password, uploads, `systems/` console versions of the prompts,
`global_skills/` instance skill library with the `learned/` airlock), `user_sandboxes/` (one folder per
user, mounted on `/work`), `user_skills/`, `user_skins/` (imported
skins), `logs/`, and
`../mcp_custom_servers/` (next to the repository).

## Database

- Engines: **SQLite** (default, better-sqlite3) and **PostgreSQL** (pg),
  chosen by `database.backend` in `config.json` or `APP_DB_*`; the
  password comes from `APP_DB_PASSWORD` or `user_db/.db_password`, never from
  `config.json`.
- `packages/db/src/`: `ouvrir.ts` (opening according to the settings),
  `sqlite.ts` (serialized writes and transactions), `postgres.ts` (bounded
  pool, values and errors read back as in SQLite), `dialecte.ts` (SQL specific
  to each engine), `schema/` (reference schema, one file per domain),
  `init.ts` (schema setup), `migration.ts` (`MIGRATIONS_TS`, tracked in `schema_migrations`).
  Transfer between engines: `apps/core/src/ops/transfert.ts`. `./elpis configure`
  goes through the core (`exploitation.mjs db check`, `admin`, `connecteur`).
- Hot switchover: `apps/core/src/ops/bascule.ts` (maintenance mode, 503 on
  writes, incremented generation), driven by the console or
  `./elpis db`.

## Sandbox and execution

One Docker container **per user** (`elpis-sb-<user>`, `elpis.*`
labels), image `elpis/sandbox`,
the user's folder mounted on `/work`, network cut off except for an assigned
network profile, memory / CPU / process limits, only the necessary capabilities
(`CAPABILITIES`, without `NET_RAW` or `MKNOD`). The
container is the security boundary: every operation on `/work` runs
there, through its agent (below), under the container's UID, the only one to
write there (files 0644, folders 0755). The host neither reads nor writes `/work`
(exceptions: `du` for the quota, account deletion, creation of
`P/work`; see `docs/sandbox-gateway.md`). Git runs in the container, through the agent
(`apps/toolhost/src/files/git.ts`); its network operations go through the host's
authenticating relay (`apps/toolhost/src/files/relais-git.ts`): one ticket per operation,
only the operation's repository reachable, the connector's credential added
by the host, never in the sandbox.

In each container, an **agent** (`services/sandbox-agent/server.py`,
Python, standard library) executes the operations on `/work` that the host asks of it: HTTP on
`/run/elpis/agent.sock` (mounted folder `<user>/.elpis-agent`), code mounted
read-only from the application, started on demand under the container's
UID, relaunched if it does not have the application's version. The tool host reaches it
through `apps/toolhost/src/files/agent.ts`, which opens the socket
without following a link and treats every response as untrusted. The tool host is the only
process that runs the `docker` client or reaches a container and its sockets: the core
(main, console, `./elpis backup`) calls its internal routes (`/api/internal/…`, service
token and signed identity).

## External tools (MCP, OAuth, OpenAPI)

The sandbox tool families are served by the **tool host**
(`apps/toolhost`; Office by a Python worker), over MCP per family
(`/mcp/<family>`). External clients reach it through the app's origin:
the **relay** `apps/core/src/relay/routes.ts` (`/api/mcp-bridge[/<family>]`)
verifies the client's token — personal token (`packages/auth/src/jetons.ts`,
stored as a fingerprint) or OAuth token (`packages/auth/src/oauth.ts`,
`apps/core/src/tools/mcp/routes-oauth.ts`: Elpis is its own authorization
server) — then presents the host with a signed delegation token
(`packages/mcp/src/delegation.ts`) that carries the account and its families: the
client's token never leaves the relay. The account-bound families
(memory, tasks, skills, charts) are served by main itself. The **OpenAPI facade** (`apps/core/src/tools/openapi.ts`)
exposes the same tools over plain HTTP. The **browser** (`services/browser/`)
runs inside each account's sandbox: its local filtering relay (`proxy_guard.js`)
reaches the sandbox loopback directly and sends everything else to the account's
secret relay in the tool host (`packages/browser/src/relais.ts`).

## Invariants

- **Process separation.** The admin routes are **mounted**
  only in `APP_MODE=admin` (or `full`): absent from the main process, this
  is not a runtime check. The admin process runs under the same
  unprivileged account, never as root.
- **Byte-stable system head.** A single `role: system` message, in a fixed
  order (`apps/core/src/context/assemblage.ts`), for the engine's prefix cache;
  the set of tools does not vary from one message to the next; compaction
  summaries are never merged into the base.
- **A single counting authority**: `apps/core/src/context/tokens.ts`.
  No decision relies on a characters/token ratio.
- **Pruning** (`apps/core/src/context/elagage.ts`): never modifies the
  working messages, never separates a tool call from its result, does not
  truncate the last desktop perception, keeps the system messages and
  the most recent ones.
- **Tools**: executing a call never throws (error returned as JSON);
  the MCP pool never replays a call that may already have acted.
- **Configuration**: environment variable > `config.json` > default; a
  console-editable setting is reread live (`liveConfigValue()`,
  `configView()` of `packages/config/src/vivant.ts`, lint rule
  `elpis/reglages-vifs`), otherwise the console announces it as "Restart
  required"; never modify the dictionary returned by `configView()`.
- **State shared between processes** (main, admin, tool host):
  only the database or the internal channel. main is a single process: its running
  turns, presence locks and cancellations live in memory. A
  cancellation never goes through system events (leak of
  conversation identifiers).
- **Database**: portable SQL via `packages/db/src/dialecte.ts`; a new
  table or column is a `MIGRATIONS_TS` migration
  (`packages/db/src/migration.ts`); on the Python side, every `db()` has its `close()`.
- **Scheduled tasks** (routines, maintenance, backups): in main, a
  single active scheduler across processes (`apps/core/src/routines/meneur.ts`),
  never in the admin process.
- **Sandbox**: the container is the barrier; every operation on `/work`
  goes through the container's agent (`apps/toolhost/src/files/`), never through a host `open`,
  `readdir`, `chmod` or `rm` (exceptions, metadata only:
  `docs/sandbox-gateway.md`); no host-side `git` on a sandbox repository;
  every container goes through network profile resolution (a profile imposed
  by the administrator wins). Only the tool host drives Docker and the containers
  (lint rule `no-restricted-imports` on `apps/core/src`,
  `apps/core/test/architecture-bacs.test.ts`).

## Tests

The tests (Vitest for TypeScript, pytest for the remaining Python, real
journeys in Chromium) live in the maintainers' development repository,
which runs them before every merge. In this repository: `npm run typecheck`,
`npm run lint` and `npm run build` ([AGENTS.md](AGENTS.md),
[CONTRIBUTING.md](CONTRIBUTING.md)).
