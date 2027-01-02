# Architecture

Elpis code map: the processes, the packages, where everything lives and the
invariants that hold it together. This document stays short and follows the code;
the detail (API, schemas, sequences, subsystems) is in
[docs/architecture.md](docs/architecture.md) and the per-domain pages below; where
they differ, this file and the code are authoritative. The history of the core rules (agent loop, chat
flow) is in the git history.

## Where the detail is

| Domain | Page |
|---|---|
| Diagrams (processes, deployment, sandbox network, chat sequences), shared state, cross-cutting security | [docs/architecture.md](docs/architecture.md) |
| Database | [docs/database.md](docs/database.md) |
| Context harness, agent loop, chat turn | [docs/agent-loop.md](docs/agent-loop.md) |
| LLM concurrency, inference targets, sampling | [docs/llm.md](docs/llm.md) |
| Metrics engine | [docs/metrics.md](docs/metrics.md) |
| Frontend | [docs/frontend.md](docs/frontend.md) |
| Subagents and agent bank | [docs/subagents.md](docs/subagents.md) |
| Docker sandbox, its network and its profiles | [docs/sandbox.md](docs/sandbox.md) |
| Sandbox gateway: container agent, Git relay | [docs/sandbox-gateway.md](docs/sandbox-gateway.md) |
| Agent tools, approvals | [docs/tools.md](docs/tools.md) |
| Browser tool | [docs/browser-tool.md](docs/browser-tool.md) |
| Projects | [docs/projects.md](docs/projects.md) |
| Skills | [docs/skills.md](docs/skills.md) |
| Long-term memory | [docs/memory.md](docs/memory.md) |
| Routines | [docs/routines.md](docs/routines.md) |
| Voice engine | [docs/voice.md](docs/voice.md) |
| Secrets vault, Git accounts, provider keys | [docs/secrets.md](docs/secrets.md) |
| Rules of the HTTP API | [docs/api-rules.md](docs/api-rules.md) |
| Interface languages | [docs/i18n.md](docs/i18n.md) |
| Security journal: every event | [docs/audit-events.md](docs/audit-events.md) |
| Known issues | [docs/known-issues.md](docs/known-issues.md) |

## Overview

Elpis is a self-hosted **multi-process** application: the TypeScript core
(Node, Fastify) serves the interface and orchestrates the LLM, a tool host
runs the MCP tools, each user has their own Docker container (where the
browser also runs), and satellite services (screen control, voice) are
optional and linked by HTTP.

| Process | Port | Entry | Role |
|---|---|---|---|
| **main** | 8001 | `apps/core/dist/main.mjs` (Node, `APP_MODE=main`) | chat, editor, sandbox, routines, static files; one process |
| **admin** | 8002 | `apps/core/dist/main.mjs` (Node, `APP_MODE=admin`) | admin console and `/api/admin/*`; one process |
| **toolhost** | 8765 | `apps/toolhost/dist/main.mjs` (Node) | MCP tool host (streamable HTTP `/mcp[/<family>]`, SSE), sandbox and terminal API; the only process that drives Docker; judges every connection of the sandboxes and makes those of their browser and of Git; its own database `user_db/toolhost.db`; serves its tool families itself, including Office (Word, PowerPoint and Excel files, made in its own threads) |
| **sandbox agent** | — (Unix socket in each sandbox) | `services/sandbox-agent/server.py` | file operations on `/work`, run by each account's container, started on demand by the tool host |
| **network forwarder** | — (loopback of each sandbox) | `services/sandbox-agent/egress.py` | hands the connections of a sandbox, which has no network card, to the network proxy; started by the tool host |
| **network proxy** | — (Unix socket per account) | `packages/sandbox/src/egress-main.ts` (bundle `apps/toolhost/dist/egress.mjs`) | makes the connections of the sandboxes' programs that the tool host allows; one container per instance, `elpis-egress-<id>`, under an account of its own, without Docker nor any secret; started by the tool host |
| **browser-service** | — (Unix socket in each sandbox) | `services/browser/src/main.ts` (bundle `dist/main.mjs`) | driven browser (Node + Playwright), started by the tool host inside each account's sandbox — optional |
| **whisper.cpp / Piper** | 8090 / 8091 (loopback) | `deploy/voice/` | speech to text and text to speech — optional |
| **desktop-agent** | 8765 (on the controlled machine) | `desktop-agent/` | Windows (pywinauto) / Linux (AT-SPI) screen control — optional |
| **llama-server** | 8080 | llama.cpp, outside the repository | local inference; or any OpenAI-compatible engine, or a remote provider |
| **Caddy** | 443 / 8443 | `deploy/caddy/` | HTTPS front end — optional |

`./elpis start` launches toolhost, main and admin;
`sudo ./elpis service install` turns them into systemd services (`elpis.target`).
The tool host starts the rest when it is needed: the container of an account,
its agent, its forwarder and its browser, and the network proxy with the first
sandbox that has a network.

## The path of a message

A chat turn, from the request to the last event:

1. **Entry.** The interface sends `POST /api/chat-saved-stream3`
   (`apps/core/src/chat/routes.ts`). Admission (`apps/core/src/turn/ouverture.ts`,
   `admission.ts`) authenticates, then refuses if a compaction or a
   generation is already running on this conversation (409). The account's cap on
   simultaneous engine requests (`llm.max_requests_per_user`) refuses nothing:
   extra requests wait their turn. Preparation (`turn/preparation.ts`) then decides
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
4. **Model state.** Each engine manages its own concurrency; when it loads its
   models on demand (llama.cpp in router mode), the turn reads its inventory
   and reports a model being loaded (`apps/core/src/llm/scheduler/process.ts`).
5. **Loop.** A single path, with tools: the orchestrator
   (`apps/core/src/loop/orchestrateur.ts`) collects the tools from the MCP
   pool and assembles the system head, then, at each iteration, an LLM turn
   (`loop/tour-llm.ts`): compaction gate, periodic pruning,
   fitting to the context, model call (native Anthropic or OpenAI-compatible).
   Then the execution of the batch of tool calls, the same for native calls
   and calls written in text (`loop/dispatch-outils.ts`,
   `execution-outils.ts`): mutating tools one by one, the others in
   bounded parallel, results returned in order; traits of each tool in
   `apps/core/src/tools/traits.ts`. With the approvals beta on, a call that acts
   outside the sandbox first waits for the user's answer (`loop/approvals.ts`,
   `network-approvals.ts`; [docs/tools.md](docs/tools.md#approvals)). The final answer, the synthesis on limit and
   the error exit are in `loop/sortie.ts`.
6. **Tools.** The MCP pool (`apps/core/src/tools/mcp/clients.ts`) reaches the
   **tool host** (`apps/toolhost`, :8765, a required service: the core never
   launches it itself); the account's identity travels in `_meta`. The
   account-bound families (memory, tasks, skills, charts) are served
   in-process by main (`tools/mcp/en-processus.ts`).
7. **Execution.** Shell commands run in the user's container
   (`docker exec`, privileges lowered to UID 10001); their network connections go
   through the network proxy, which asks the tool host about each one under the
   account's network profile. File tools,
   the editor and Git go through that container's agent
   (`services/sandbox-agent/`, client `apps/toolhost/src/files/`), under the same
   UID; network Git operations launched by Elpis go through the host's
   authenticating relay (`apps/toolhost/src/files/git-relay.ts`).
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

### Repository layout

```text
apps/
  core/         TypeScript core (main and admin processes)
  toolhost/     MCP tool host (tools, sandbox, terminal)
  frontend/     Vue interface (workspace @elpis/web)
packages/       TypeScript packages shared by the apps (@elpis/*)
services/
  browser/        driven browser (Node + Playwright), runs in each sandbox
  sandbox-agent/  agent and network forwarder of each sandbox container (Python standard library)
desktop-agent/  screen-control agent for the controlled machines (Python); frozen
deploy/         installer, Caddy, sandbox image, voice, systemd, remote tool host
tools/          repository tooling (version, scope check, Tailwind generator, demo)
docs/           guides, configuration, operations (the `fr/` folder holds the French guides)
tests/          Python tests, fixtures, real journeys: on the development branch `devs/main` only
elpis           operations CLI
install.sh      installer
```

Shipped content and written data are separate: `apps/core/skills/` (shipped
skills) and `apps/core/systems/` (shipped prompts) are read-only for every
service; what the application writes goes under `user_db/`
(`global_skills/` for the instance skill library, `systems/` for the prompts
edited in the console), `user_sandboxes/` and the other data folders listed
below. No service writes into a code folder.

### Layers and names

Inside an app, `src` is cut into members: its first-level folders and its root
files. In the interface, `features/<name>` and `components/<name>` are one
member. Each member sits in a layer; `tools/features.mts` is the map, and two
lint rules read it:

- `elpis/layer-order`: a member imports its own layer and the layers below it,
  never one above;
- `elpis/feature-door`: a member that has an `index.ts` is imported through it
  only.

The imports that already broke a rule are counted, file by file, in
`eslint-suppressions.json`; a count only goes down.

Layers, from bottom to top:

- core: platform, services, engine, features, console, assembly
- toolhost: platform, services, engine, features, assembly
- web: platform, shared, features, shell

A name is the same in every app that has it (`apps/core/src/<name>/`,
`apps/toolhost/src/<name>/`,
`apps/frontend/src/{features,components}/<name>/`); the map also lists the root
files of each `src`.

| Name | core | toolhost | web |
| --- | --- | --- | --- |
| `accounts` | services |  |  |
| `admin` | console |  | features |
| `agents` |  |  | features |
| `app` |  |  | shell |
| `appearance` | features |  |  |
| `audit-log` | platform |  |  |
| `auth` |  |  | shared |
| `charts` | features |  |  |
| `chat` | engine |  | features |
| `cli` | console |  |  |
| `common` |  |  | shared |
| `context` | engine |  |  |
| `desktop` | features |  | features |
| `editor` |  |  | features |
| `entries` |  |  | shell |
| `events` | platform |  |  |
| `executions` | features |  |  |
| `files` |  | services |  |
| `git` | services | features |  |
| `identity` | services |  |  |
| `images` | features |  | features |
| `jobs` | features |  |  |
| `llm` | services |  |  |
| `loop` | engine |  |  |
| `mascot` |  |  | features |
| `mcp` |  | engine |  |
| `memory` | features |  |  |
| `notifications` | services |  |  |
| `observability` | services |  |  |
| `office` |  | features |  |
| `ops` | console |  |  |
| `platform` |  |  | platform |
| `projects` | features |  | features |
| `prompts` | engine |  |  |
| `relay` | services |  |  |
| `root` |  |  | shell |
| `routines` | features |  | features |
| `sandbox` | services | services |  |
| `secrets` | services |  | features |
| `settings` | features |  | features |
| `skills` | features |  | features |
| `studio` |  |  | features |
| `styles` |  |  | platform |
| `templates` |  |  | features |
| `terminal` |  | features | features |
| `tools` | engine |  |  |
| `turn` | engine |  |  |
| `types` |  |  | platform |
| `utils` |  |  | platform |
| `voice` | features |  | features |
| `web` | platform |  |  |
| `web-preview` | features |  | features |

### `apps/core/` — the TypeScript core

- `src/main.ts` (process, signals), `composition.ts` (assembly),
  `modules-main.ts` and `modules-admin.ts` (the features of each process, in
  boot and mount order; each feature is a `CoreModule`, `core-module.ts`),
  `mode.ts` (`APP_MODE`: `main` or `admin`). A process loads its own list only:
  the chat loads no console code, the console no part of the conversation engine.
  Each feature folder holds its HTTP routes (`routes.ts`, sometimes
  `http-routes.ts` or `routes-<topic>.ts`); `desktop/` holds the routes of the
  desktop machines and of the desktop agent's installers.
- Chat: `turn/` (admission, preparation, execution, NDJSON pump, persistence,
  a turn's history), `loop/` (agent loop: tool dispatch, approvals, calls written
  in text, stream tags, result contract), `chat/` (conversation storage, prompts,
  templates, compaction, cancel and approval routes), `prompts/` (prompt texts and
  the console's edits), `projects/` (projects and the chats they hold).
- LLM: `llm/` (providers, per-request target, parameters, health,
  capabilities, `scheduler/`), `context/` (budget, pruning, assembly,
  compression).
- Tools and content: `tools/` (catalog, categories, MCP pool and in-process
  families, OpenAPI facade, built-in tools), `relay/` (to the tool host and
  the MCP bridge), `sandbox/` (the sandbox of an account, asked of the tool
  host), `web-preview/` (servers of the sandbox shown by the editor), `memory/`,
  `skills/`, `charts/`, `images/`, `voice/`, `appearance/` (skins and mascots),
  `web/` (pages, static files).
- Accounts and security: `accounts/` (sessions, personal tokens, beta features),
  `settings/` (settings document of an account),
  `identity/` (SSO, directory, rights), `secrets/` (vault, connectors'
  secrets), `git/` (connectors and pull requests), `audit-log/` (audit
  journal, search, retention).
- Operations: `admin/` (console), `ops/` (backups, database switchover,
  maintenance, restart), `cli/` (commands behind `./elpis`),
  `observability/` (metrics, usage, journals), `events/`, `routines/`,
  `jobs/`, `executions/`, `notifications/`.
- `packages/` (each one `@elpis/<name>`):
  - `common`: small shared helpers (JSON, text, best-effort handling);
  - `config`: instance settings (environment > `config.json` > default, live reread);
  - `contracts`: shared contracts (NDJSON events, error shapes, JSON schemas);
  - `db`: SQLite and PostgreSQL engines, dialects, schema and migrations;
  - `http`: Fastify base shared by the core and the tool host;
  - `security`: encryption, passwords, identity header, audit journal;
  - `auth`: sessions, CSRF, access guards, personal and OAuth tokens;
  - `locks`: file locks shared between processes;
  - `sandbox`: Docker CLI, names and labels, network profiles, the relay and the proxy that apply them, paths closed to the assistant, lifecycle lock;
  - `browser`: shared browser (sessions, destination guard, site memory, client of the browser service);
  - `mcp`: MCP client side (pool, `mcp.json` manifest, delegation);
  - `mcp-tools`: MCP server side for the tool families (toolkit, tokens, transports);
  - `skills`: reading of the shared skill library;
  - `i18n`: interface languages (catalogues, formats, check of the texts);
  - `images`: pixel handling without native modules;
  - `office`: Word, PowerPoint and Excel files created, read and edited as Open XML, run in threads of the tool host;
  - `bureau`: screen-control agents of the LAN machines (frozen zone).
- `apps/toolhost/`: tool host (`src/mcp/` the families: files, shell, git,
  browser, desktop, office and skill scripts;
  `src/sandbox/`, `src/terminal/`, `src/files/` the client of the container agent).

### `apps/frontend/` — the interface

- npm workspace `@elpis/web` (TypeScript, Vue 3.5, Vite): `npm run build:web`
  writes `apps/frontend/dist/`; two entries `src/entries/main.ts` (application) and
  `admin.ts` (console), placed in `index.html` and `admin.html` by
  `<!-- @entree … -->` (manifest read by `apps/core/src/web/pages.ts`).
- `src/platform/` (HTTP client, `ApiResult`, NDJSON reader),
  `src/features/<domain>/` (typed logic; the domains are in the table above),
  `src/components/<domain>/` (SFCs), `src/utils/`; network
  contracts validated by `@elpis/contracts` (Zod). Console: pages in
  `features/admin/registry.ts`, their settings in `features/admin/settings/` (one line
  each, drawn by the pages and read by the Ctrl+K search).
- Roots `src/components/root/{App,AppConsole}.vue` on `src/app/root/`
  (shared state, session, module mounting, keyboard, notifications);
  `index.html` and `admin.html` are shells. The build embeds the Vue
  runtime without a template compiler; the pages carry a strict CSP
  (`security.csp`).
- `css/style.css` (ordered `@import` list of the area files `css/<area>.css`: tokens, bridge, rail, console…; the
  import order is the cascade), `css/style.tailwind.css` (**generated**),
  `css/skins/` (bundled skins and their registry `skins.json`); `vendor/`:
  Phosphor and the generator's Tailwind compiler; the other libraries
  (Vue, Monaco, xterm, ECharts, Marked, highlight.js, Mermaid,
  DOMPurify, Zod) are npm packages at pinned versions.

### Services and deployment

- `apps/toolhost/`: tool host deployable on its own (MCP, sandbox, terminal;
  `deploy/toolhost/` for a remote machine), token
  `user_db/.local_mcp_token` + signed identity header.
- `services/browser/`, `desktop-agent/`: see the process table.
- `deploy/`: Caddy, sandbox image (`docker/sandbox/` then `docker/sandbox-browser/`, `elpis/sandbox:1.8.1`),
  remote toolhost, voice (whisper.cpp :8090, Piper :8091),
  configuration wizard (`configure.py`, `wizard.py`, `tui.py`).
- `install.sh`, `elpis` (operations CLI), `make_release.sh` (offline
  package), `tools/generate_tailwind_css.mts`.
- `apps/core/systems/` (prompts, in English), `apps/core/skills/` (shipped skills):
  read-only for the services; their edited copies are written under `user_db/`.

### Runtime data (outside the repository)

`config.json` (root), `user_db/` (SQLite database, session secret, tokens,
database password, uploads, `systems/` console versions of the prompts,
`global_skills/` instance skill library with the `learned/` airlock), `user_sandboxes/` (one folder per
user, mounted on `/work`), `user_skills/`, `user_skins/` (imported
skins) and `logs/`.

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
the user's folder mounted on `/work`, no network card (see the network below),
memory / CPU / process limits, only the necessary capabilities
(`CAPABILITIES_SUDO`, without `NET_RAW` or `MKNOD`). The
container is the security boundary: every operation on `/work` runs
there, through its agent (below), under the container's UID, the only one to
write there (files 0644, folders 0755). The host neither reads nor writes `/work`
(exceptions: `du` for the quota, account deletion, creation of
`P/work`; see `docs/sandbox-gateway.md`). Git runs in the container, through the agent
(`apps/toolhost/src/files/git.ts`); its network operations go through the host's
authenticating relay (`apps/toolhost/src/files/git-relay.ts`): one ticket per operation,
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

The **network** of the containers is held by the tool host too. In each container, a
forwarder (`services/sandbox-agent/egress.py`) hands the TCP connections and the DNS queries
to the account's relay (`packages/sandbox/src/egress-relay.ts`), over
`/run/elpis-net/egress.sock`. That relay runs in the proxy, a container under an account of its
own (`egress-proxy.ts`): it asks the tool host about each destination, connects and carries. The
tool host judges it under the network profile the account has at that moment (`egress-rule.ts`:
what no rule allows is refused), resolves the name and records it in the security journal; a
change of profile cuts the connections it no longer allows. The rules set in the container only lead to the
forwarder: without them, nothing leaves. The browser's relay (`packages/browser/src/relay.ts`)
and the Git relay (`apps/toolhost/src/files/git-relay.ts`, under the profile's Git rule on top)
follow the same rule. Diagram:
[docs/architecture.md](docs/architecture.md#sandbox-network).

## External tools (MCP, OAuth, OpenAPI)

The sandbox tool families are served by the **tool host**
(`apps/toolhost`), over MCP per family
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
runs inside each account's sandbox: its local filtering relay (`proxy_guard.ts`)
reaches the sandbox loopback directly and sends everything else to the account's
secret relay in the tool host (`packages/browser/src/relay.ts`).

## Invariants

- **Process separation.** The admin routes are **mounted**
  only in `APP_MODE=admin`: absent from the main process, this
  is not a runtime check. The admin process runs under an unprivileged
  account (`elpis-admin` under systemd), never as root.
- **Byte-stable system head.** A single `role: system` message, in a fixed
  order (`apps/core/src/context/assemblage.ts`), for the engine's prefix cache;
  the set of tools does not vary from one message to the next; compaction
  summaries are never merged into the base.
- **A single counting authority**: `apps/core/src/llm/tokens.ts`.
  No decision relies on a characters/token ratio.
- **Pruning** (`apps/core/src/context/elagage.ts`): never modifies the
  working messages, never separates a tool call from its result, does not
  truncate the last desktop perception, keeps the system messages and
  the most recent ones.
- **Tools**: executing a call never throws (error returned as JSON);
  the MCP pool never replays a call that may already have acted.
- **Configuration**: environment variable > `config.json` > default; a
  console-editable setting is reread live (`configFile()`, the typed view, or
  `configView()` of `packages/config/src/live.ts`, lint rule
  `elpis/live-settings`), otherwise the console announces it as "Restart
  required"; never modify the dictionary returned by `configView()`.
- **State shared between processes** (main, admin, tool host):
  only the database or the internal channel. main is a single process: its running
  turns, presence locks and cancellations live in memory. A
  cancellation never goes through system events (leak of
  conversation identifiers).
- **Database**: portable SQL via `packages/db/src/dialecte.ts`; a new
  table or column is a `MIGRATIONS_TS` migration
  (`packages/db/src/migration.ts`).
- **Scheduled tasks** (routines, maintenance, backups): in main, a
  single active scheduler across processes (`apps/core/src/routines/leader.ts`),
  never in the admin process.
- **Sandbox**: the container is the barrier; every operation on `/work`
  goes through the container's agent (`apps/toolhost/src/files/`), never through a host `open`,
  `readdir`, `chmod` or `rm` (exceptions, metadata only:
  `docs/sandbox-gateway.md`); no host-side `git` on a sandbox repository;
  no sandbox has a network of its own: the tool host judges each of its
  connections, under the account's current network profile (one imposed by the
  administrator wins), and what no rule allows is refused. Only the tool host drives Docker and the containers
  (lint rule `no-restricted-imports` on `apps/core/src`,
  `apps/core/test/architecture-bacs.test.ts`).

## Tests

The tests (Vitest for TypeScript, pytest for the remaining Python, real
journeys in Chromium) live on the development branch, `devs/main`, where they
run before every merge ([docs/testing.md](docs/testing.md)). On `main`:
`npm run typecheck`, `npm run lint` and `npm run build` ([AGENTS.md](AGENTS.md),
[CONTRIBUTING.md](CONTRIBUTING.md)).
