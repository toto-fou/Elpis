# AGENTS.md

Instructions for coding agents (and humans) who modify Elpis:
commands, conventions, known pitfalls. For the code map, read
[ARCHITECTURE.md](ARCHITECTURE.md); for the interface,
[PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md).

## The project at a glance

**Self-hosted** LLM assistant: agentic chat (MCP tools, subagents,
memory, skills), code editor on a per-user Docker sandbox,
routines, admin console. Core (main, admin) and tool
host in TypeScript (Node 24, Fastify); interface in TypeScript and Vue 3
(SFCs compiled by Vite). Still in Python: `desktop-agent/`, the sandbox agent
and network forwarder (`services/sandbox-agent/`), the installation
(`deploy/configure.py`, `deploy/wizard.py`) and the local text-to-speech server
(`deploy/voice/tts/`). Inference
`llama-server` (llama.cpp) or any OpenAI-compatible engine. Interface in
French and English (texts in `packages/i18n/locales`), documentation in English. MIT license.

`docs/architecture.md` is detailed; when in doubt, the code is authoritative, then
ARCHITECTURE.md.

## Install and run

```bash
./install.sh                                  # Debian 12/13, Ubuntu 24.04: Node 24 in node/, venv in venv/
./elpis start | stop | restart | status       # all services
./elpis logs [toolhost|main|admin|browser] [-f]
./elpis doctor                                # diagnostics
./elpis db info | check TARGET | transfer --to TARGET | use sqlite|TARGET
```

Manual launch (from the root: the server reads `apps/frontend/` relative
to the current directory):

```bash
npm ci && npm ci --prefix services/browser && npm run build               # core, tool host, browser service and frontend bundles (apps/frontend/dist)
ELPIS_RACINE=$PWD node/bin/node apps/toolhost/dist/main.mjs              # MCP tool host :8765
ELPIS_RACINE=$PWD APP_MODE=main LOCAL_MCP_URL=http://127.0.0.1:8765/mcp \
  node/bin/node apps/core/dist/main.mjs                                  # chat :8001
ELPIS_RACINE=$PWD APP_MODE=admin LOCAL_MCP_URL=http://127.0.0.1:8765/mcp \
  node/bin/node apps/core/dist/main.mjs                                  # console :8002
```

Default ports: main 8001, admin 8002, MCP tools (`toolhost`) 8765
(the browser has no port: it runs in each sandbox),
`llama-server` 8080. The instance configuration is `config.json` at the root
(not versioned; template: `config.example.json`). The `?v=` of the files
the pages link is rewritten to each file's fingerprint (modification time
and size), cached as immutable: a changed file gets a new URL.

## Verify a contribution

```bash
npm ci                 # Node ≥ 24 (.nvmrc); exact dependencies, a single package-lock.json
npm ci --prefix services/browser   # the browser service's own dependencies (Express, Playwright)
npm run typecheck      # tsc (core, tool host, packages, browser service) and vue-tsc (interface)
npm run lint           # ESLint
npm run build          # core, tool host, browser service and frontend bundles
npm run format         # applies Prettier (npm run format:check to verify)
```

Branches: `devs/main` is the development branch. It is always ahead of
`main`, holds the work in progress and the full test suite (TypeScript,
Python, real journeys in Chromium): see [docs/testing.md](docs/testing.md).
Work is integrated and tested there, with its tests. Pull requests target
`main`, without the test kit, and must pass its CI (the commands above).
Describe in the pull request what you tried by hand (screen, command, edge
case).

Remaining Python (`deploy/`, agents): `venv/bin/ruff check .`
(rules in `pyproject.toml`, ruff is installed by `requirements.txt`).

## TypeScript

npm workspace at the root: applications in `apps/` (`apps/core`:
main and admin; `apps/toolhost`: tool host), shared packages in
`packages/` (`@elpis/auth`, `browser`, `bureau`, `common`, `config`,
`contracts`, `db`, `http`, `i18n`, `images`, `locks`, `mcp`, `mcp-tools`,
`office`, `sandbox`, `security`, `skills`), interface in
`apps/frontend/` (workspace `@elpis/web`). The browser service
(`services/browser/`, run only inside each sandbox) is typed with the same
rules but keeps its own npm dependencies (`services/browser/package.json`,
mounted in the sandboxes): sources in `services/browser/src` (one module per
route family in `src/routes`, shared state in `src/context.ts`), bundled
into `services/browser/dist/main.mjs` by `npm run build:browser`.

<!-- REUSE-IgnoreStart -->

- **Code**: header `// SPDX-License-Identifier: MIT` then `/** path — role */`;
  comments kept to a minimum: at most one line per function, in English,
  with no audit trail (the long why goes in the commit message or `docs/`);
  ESM, strict TypeScript, erasable syntax only (no `enum` or `namespace`),
  `import type` for types; no floating promises (lint).

<!-- REUSE-IgnoreEnd -->

- **Shared contracts**: `@elpis/contracts` (Zod schemas of the routes and the stream;
  `npm run generer -w @elpis/contracts` writes `.d.ts` and JSON schemas to `dist/`).
- **No Python emulation**: the helpers that imitate Python live in `legacy/` folders
  (`@elpis/common/legacy`, `@elpis/http/legacy`, and `@elpis/bureau/regex-py` for the
  desktop zone); lint (`elpis/legacy-path`, `elpis/legacy-dynamic-import` for `import()`)
  refuses them outside the frozen zones, `legacy/` itself and its tests; the one list
  of files allowed is `LEGACY_ZONES` in `eslint.config.mjs`. Write the native form,
  and a Zod schema where unknown input enters.
- **JSON**: where bytes are signed or stored (audit journal, chat signatures),
  `@elpis/common` writes the fixed form through `canonicalJson` and
  `suffixSignatureJson`; everywhere else use `JSON.stringify` and `JSON.parse`.
- **Dependencies**: exact versions (`.npmrc`); permissive licenses (MIT,
  Apache-2.0, ISC, BSD) for everything shipped, MPL-2.0 or BlueOak allowed
  for non-distributed development tools only; the build rejects a
  shipped package outside the policy of `THIRD_PARTY_LICENSES/policy.json`. npm 11
  blocks unapproved install scripts: `npm install-scripts approve
<package>` after review (`allowScripts` field). A runtime dependency
  is listed in `THIRD_PARTY_NOTICES.md` (`npm run licences` rewrites
  `THIRD_PARTY_LICENSES/npm-*.txt`).

## Generated files

- `apps/frontend/css/style.tailwind.css`: after adding utility classes
  in an SFC, a TS module or a template (`.vue`, `.ts`, `.html`,
  `.js`), run `node tools/generate_tailwind_css.mts` (Playwright required, resolved in
  `services/browser/node_modules` or `ELPIS_NODE_MODULES`). Never edit it by
  hand.
- `docs/media/help/<language>/*.webm`: clips of the user guide in each language
  it is written in (VP9, 5 s for one gesture, 120 KB at most each), recorded by
  the scenarios of the development branch (`tests/frontend/clips/`, see
  `docs/testing.md` there). After changing a screen a clip shows, re-record it in
  every language; never add a GIF or an unrecorded video.
- `apps/frontend/dist/`, `apps/core/dist/`, `apps/toolhost/dist/`,
  `services/browser/dist/`: produced by `npm run build`, never versioned.

## Conventions

**Language and naming**

- Code identifiers, file and folder names, comments and commit messages are
  **English**. One plain English word per domain
  concept, the same everywhere. No new French name. A file a lot reworks moves entirely to English:
  identifiers, comments and file name, with their importers. External contracts keep their names:
  stored keys (database, config, `localStorage`), REST fields, and the CSS classes, `data-*`
  attributes and ids that skins or tests rely on. History stays as it is.
- Interface texts live in the **catalogues** (`packages/i18n/locales/<language>/<namespace>.json`),
  never in the code: `t("namespace:key")` from `apps/frontend/src/platform/i18n.ts`, keys typed from
  English; see [docs/i18n.md](docs/i18n.md). French keeps the formal "vous"; labels of one or two
  words, the detail in `title`, the placeholder text or the documentation. Server messages
  (HTTP errors, logs), the CLI and the installer are in English only.
- **No emoji** in the interface (✓ ✗ ⚠ tolerated); Phosphor icons.
- System prompts (`apps/core/systems/*.md`) are in **English**, with no emoji,
  within their character budgets.

**Error handling: zero silent failure**

Every `catch`, `.catch` and `except` does exactly one of:

- **Handle**: narrow to an expected, named error (`isErrno(e, "ENOENT")`), act,
  rethrow everything else.
- **Report**: log with context `[domain] action: cause`, then rethrow with
  `cause` or return a typed failure the caller must handle.
- **Best effort**: cleanup or a non-essential side effect, through
  `bestEffort(label, fn)` from `@elpis/common`, which logs.
- **Show**: a generic message to the user ("ask your administrator");
  the detail goes to the server log and `./elpis doctor`.

Forbidden: an empty `catch` (a comment alone counts as empty),
`.catch(() => {})`, `.catch(() => null)`, `.catch(() => undefined)`, a
fallback without narrowing and trace, `except: pass`, `|| true` or
`2>/dev/null` in a script without a reason on the same line. ESLint and ruff
enforce it, with a suppression baseline that only shrinks.

**Python code** (remaining: desktop-agent, sandbox agent and forwarder, deploy)

<!-- REUSE-IgnoreStart -->

- New source file: first line `# SPDX-License-Identifier: MIT`,
  then a one-line header docstring "path — role".

<!-- REUSE-IgnoreEnd -->

- Comments in English, in the present tense, at most one line per function: the
  rule, its reason. No audit trail in the code (date of finding, batch
  identifier, story of the old behavior): history goes in the commit
  message.
- `from __future__ import annotations`; logging through the program's named
  logger (`elpis.deploy`, `elpis.agent`, `elpis-tts`, `desktop-agent`).
- Errors: the rules of "Error handling" above apply (never `except: pass`);
  never swallow `BaseException` or `asyncio.CancelledError`; a deliberate broad
  `except` carries `# noqa: BLE001` and a reason.
- Setting of a Python service: read from its environment (set by `./elpis`),
  documented in `docs/configuration/` (`environment-variables.md`).

**Database**

- **Portable** SQL for SQLite / PostgreSQL: go through
  `packages/db/src/dialecte.ts` for anything that differs.
- Schema: `packages/db/src/schema/` (one file per domain, `model.ts` for the types and DDL rendering); a new
  table or column = a migration added to `MIGRATIONS_TS`
  (`packages/db/src/migration.ts`); no DDL outside `packages/db` (only
  exception: the database transfer, `apps/core/src/ops/transfert.ts`).
  A migration is forward only and additive: it never drops a table or deletes
  data an install holds ([docs/database.md](docs/database.md)).

**Organization**

- TS core: HTTP routes by family (`routes*.ts` / `http-routes*.ts` in the feature
  folder, lists in `apps/core/src/modules-main.ts` and `modules-admin.ts`, one
  per `APP_MODE`); a topic's logic lives in its folder in `apps/core/src/` or in
  a `packages/` package shared with the tool host.
- Admin routes: `routes-*.ts` families in `apps/core/src/admin/`
  (admin process only); role checked by `exigerRole`
  (`packages/auth/src/garde.ts`). `is_admin` is 0, 1 (admin) or 2
  (moderator): always compare the value (`Number(is_admin) === 1`), never
  a plain truthiness test.
- Admin console: one page = one entry in the registry
  `apps/frontend/src/features/admin/registry.ts` (title, `#page` link, loaders,
  registered blocks), drawn by `components/admin/ServicePage.vue`, alone or inside its
  own `*Page.vue`. A setting = one line of `features/admin/settings/` (`block:path`,
  label, kind): its row, the search and the save bar of its page follow
  (`config.json`: `PATCH /api/admin/config`).

**Components and scope**

- A component is: a `packages/<x>`; a feature folder
  `apps/{core,toolhost}/src/<feature>/` with its routes and tests; a
  frontend feature (`features/<x>` + `components/<x>` + `test/<x>`); a contract
  domain `packages/contracts/src/rest/<domain>.ts`; the installer (`elpis`,
  `install.sh`, `deploy/`).
- A change that does not alter a component's public API (its `index.ts`, its
  package `exports`, its contract schemas) touches only that component: code,
  its tests on `devs/main`. Touching
  more than two other components requires a changed public entry point or the
  pull request label `mechanical` (broad mechanical change) or
  `cross-component`; `tools/scope.mts` checks it and blocks the merge. It
  counts one component per app, or one per feature name across the apps and
  packages, and keeps the smaller count; tests, `tools/`, `.github/`, docs and
  root files count as none.
- Inside an app, imports follow the layers and doors of
  [ARCHITECTURE.md](ARCHITECTURE.md) › Layers and names (`elpis/layer-order`,
  `elpis/feature-door`). Add a new folder or root file to `tools/features.mts`;
  add no entry for these rules to `eslint-suppressions.json`.
- One pull request = one lot: never batch several `devs/main` lots into one
  pull request.

**Frontend**

- Vite build: `apps/frontend/` is the `@elpis/web` workspace; `npm run build:web`
  writes `apps/frontend/dist/` (rerun it after any change to
  `apps/frontend/src`). Entries `src/entries/main.ts` (chat, editor, routines…) and
  `admin.ts` (console), preceded by `diagnostic.ts` (error window if nothing
  is mounted), placed by `<!-- @entree … -->`, which
  `apps/core/src/web/pages.ts` replaces with the manifest's tags
  (hashed names, long cache).
- Layout of `apps/frontend/src/`: `platform/` (HTTP client and `ApiResult`,
  NDJSON reader), `features/<domain>/` (logic and state in strict TS: auth,
  chat, editor, terminal, admin, agents, settings, routines, images,
  voice, mascot, skills, secrets), `components/<domain>/` (SFCs
  `<script setup lang="ts">`, checked by `vue-tsc`), `utils/`
  (pure functions), `app/root/` (root: shared state, session, module
  mounting, keyboard).
- Network: JSON received as `unknown` and validated at the boundaries by the Zod schemas
  of `@elpis/contracts`; `{"detail"}` errors and 422s decoded by `ApiResult`;
  chat stream typed by `EvenementFlux`, exhaustive reducer (an unknown event
  is logged, never applied). A cast is not a validation. A newly consumed
  route = its schema in `packages/contracts`.
- State: one domain per feature, passed by typed injection (`provide` /
  `inject` key, e.g. `features/chat/page/domains.ts`,
  `features/editor/domain.ts`), missing keys named at mount, a member the
  root lacks refused by the type check; no `$root`,
  no global store. Monaco, xterm and third-party objects in `shallowRef`/`markRaw`.
- Roots: `src/components/root/App.vue` (chat) and `AppConsole.vue`
  (console), each on its own root (`src/app/root/root.ts`,
  `console-root.ts`); they provide the injected domains. `index.html` and `admin.html` are just
  shells (`<div id="app">`): no template in the DOM, no classic
  script. The build embeds the Vue runtime without a template compiler
  (alias `vue.runtime.esm-bundler.js` in `vite.config.mts`) and the pages carry
  a strict CSP (`security.csp`): every template is a precompiled SFC.
- Vendor: npm packages at pinned versions, no CDN (offline production).
  Monaco (ESM and workers) and xterm are chunks loaded when the editor
  or terminal opens; Mermaid, ECharts and highlight.js are
  their distribution files, copied by Vite and loaded on demand
  (`apps/frontend/vendor.config.mts`, `src/platform/vendor.ts`).
- Rendered HTML (Markdown, SVG, previews): always sanitized by DOMPurify; no
  `v-html` on unsanitized content.
- Never a Tailwind class name composed at runtime (the generator would not
  see it); never a color class on `<body>`; colors through
  tokens (DESIGN.md).
- Every named Vue transition is declared in CSS **and** in the
  `prefers-reduced-motion` block.

**Dependencies and licenses**

- No strong copyleft dependency (GPL, AGPL) in the core.
- Every package added to a `requirements*.txt` or shipped by npm is listed in
  `THIRD_PARTY_NOTICES.md`.

## Invariants not to break

The detail and the why are in [ARCHITECTURE.md](ARCHITECTURE.md). In
short, a change must never:

- mount a console route (`/api/admin/*`) in the main process: the
  separation is done at mount time, by `APP_MODE`;
- vary the system head between two iterations (a single `role: system`,
  fixed order, same set of tools): the engine's prefix cache depends on it;
- count tokens anywhere but in `apps/core/src/llm/tokens.ts`
  (`/tokenize` or `/apply-template` request, `new URL("tokenize", base)`
  included), nor redefine the chars/token ratio (`@elpis/config`);
- separate a tool call from its result, nor modify the working messages
  during pruning;
- make a tool's execution throw (error returned as JSON), nor replay an MCP
  call that may have acted;
- keep in a module variable a state that must be shared between
  processes (main, admin, tool host): go through the database or
  the internal channel;
- route a cancellation through system events: a Stop goes through
  the turn's AbortSignal;
- read a console-editable setting into a constant frozen at
  import (`config` key reloaded by `packages/config/src/live.ts`,
  `configFile()`, `maxRecentChats()`…): lint rule
  `elpis/live-settings`;
- reorganize the chat flow (`apps/core/src/chat/routes.ts` and
  `apps/core/src/turn/`) without rereading `apps/core/src/turn/README.md`: its
  invariants (lock, cancellation, recording) and the order of NDJSON
  events;
- touch the content of `/work` from the host: everything goes through the
  sandbox agent (`@elpis/sandbox`, `apps/toolhost/src/files/`); a host `open`, `readdir`, `rm` or
  `chmod` on a path would follow links that the container can
  place at any time. The only exceptions (creation of `P/work`,
  usage, last activity, check of the closed paths, account deletion) go through the
  descriptor-based primitives of `@elpis/security` (`confinement.ts`). See
  also [docs/sandbox-gateway.md](docs/sandbox-gateway.md);
- run the `docker` client or reach a sandbox container or its sockets (file
  agent, browser service, relays) from the core (main, console, CLI): only
  the tool host does it, the core calls its internal routes
  (`/api/internal/…`); lint rule `no-restricted-imports` on `apps/core/src`
  (the core may import only `@elpis/{sandbox,browser}/shared`, see `eslint.config.mjs`) and
  `apps/core/test/architecture-bacs.test.ts`.

## Git and pull requests

- One pull request = one lot (one topic); describe the before and after.
- Commit messages in English, subject `Area: summary` (`Db: …`, `Chat: …`,
  `Sandbox: …`, `Docs: …`), body in short bullets saying why.
- Never version: `venv/`, `node/`, `node_modules/`, `config.json*`,
  `.env`, `mcp.json`, `user_*/` (database, session
  secrets, tokens, database password), `logs/`, `dist/`, archives.
- Offline release: `./make_release.sh [VERSION]` produces
  `dist/elpis-offline-<version>-<arch>/` (and its `.tar`), installed by
  `./install.sh --offline FOLDER`; the version is the product version (`npm run bump`, see `CONTRIBUTING.md`).
