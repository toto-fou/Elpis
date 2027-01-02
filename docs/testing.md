# Testing

The development test kit lives on the `devs/main` branch. `main` and the
releases ship without it.

| Path                                              | Runner                                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/*/test/`, `packages/*/test/`, `tools/test/` | Vitest, one Node project per workspace, named after its folder (`core`, `toolhost`, `common`, …, `tools`)               |
| `apps/frontend/test/`                                  | Vitest, project `web` (happy-dom), `apps/frontend/vitest.config.mts`                                                         |
| `services/browser/test/`                           | `node --test` (TypeScript run by Node's type stripping)                                                                 |
| `tests/`                                          | pytest (`pytest.ini`): deployment scripts, sandbox and desktop agents, legacy frontend JS units |
| `tests/goldens/`                                  | stream goldens and frozen-vector notes read by the tests                                                                 |
| `tests/perf/`, `tests/frontend/*-verify.mjs`      | benchmarks and Playwright harnesses, run by hand                                                                        |
| `tests/frontend/clips/`                           | scenarios that record the clips of the user guide, run by hand ([Help clips](#help-clips))                              |

`npm run typecheck` and `npm run lint` cover the test files too.
`tests/frontend/app-fluidity-verify.mjs` measures every gesture of both pages against the real core (latency to the painted answer, long tasks, slow frames, layout shifts, profile of the slowest); its header lists the options.
[`tests/README.md`](https://github.com/toto-fou/Elpis/blob/devs/main/tests/README.md) has the conventions of the kit (French text: [`tests/README_FR.md`](https://github.com/toto-fou/Elpis/blob/devs/main/tests/README_FR.md)).

## Recordings and goldens

Three kinds of frozen file, all plain JSON that a test replays and compares value for value:

| Files | What they freeze | Read by |
|---|---|---|
| `*/test/vecteurs/*.json` (`apps/core/test/vecteurs/`, `apps/toolhost/test/vecteurs/`, `packages/*/test/vecteurs/`) | recordings: inputs and the output the TypeScript code gives for pure or deterministic functions | the neighboring test, which loads it by name and checks with `toEqual` |
| `tests/goldens/*.json` | whole scenarios of the agent loop, the chat stream, the scheduler, run journals (format: `tests/goldens/README.md`) | the harness tests under `apps/core/test/loop/`, `turn/`, `scheduler/`, `executions/`, `routines/` |
| `packages/mcp-tools/test/goldens/*.golden.json`, and the JSON file `office` and `desktop` are served from (`apps/toolhost/src/mcp/<family>/`) | the tool lists: for each family the published definition of every tool (name, description, input and output schema, annotations) | the tests below |
| `*.golden.json` in `test/` (`url-verdicts`, `ip-parse`, `percent-decode`) | frozen verdicts of the URL, IP and percent-decoding readers | the test of the package |

**What the model reads is frozen on the test side.** The product defines each tool once, in
TypeScript (`<family>-tools.ts` for the text and the result, `*-arguments-schema.ts` for the
arguments), and derives the published JSON from it; the golden is the copy that text is
compared with, to the byte, key order included. A change of a description, of a default or of the
`zod` version that would alter what the model receives fails there. The tests that pin it:
`apps/toolhost/test/tool-arguments-agreement.test.ts` and
`apps/core/test/tools/tool-arguments-agreement.test.ts` (the published definitions equal the
golden's; each tool's schema accepts what the golden publishes, enum values and defaults
included, and refuses the rest), `tool-arguments-characterization.test.ts` (the exact refusal
texts), the family tests (for example `apps/toolhost/test/git-tools.test.ts`) and
`apps/core/test/tools/mcp/host-families.test.ts` (the published lists, in order).

**When a row may change.** Only for a deliberate change of behavior, edited in the same
commit as the code and listed in the pull request description (file and rows). A refactor
changes none: a diff in a recording or a golden after a code move is a regression, not an
update.

**How to update one.** By hand. No script and no test option regenerates them wholesale; the
tests only read them. Edit the row, run the test that reads the file from the repository
root (a test started from a sub-folder skips `vitest.config.mts` and its environment), read the diff
before committing it. Keep the file's form (sorted keys, two-space indent, trailing
newline; scenario goldens: `tests/goldens/README.md`).

**Adding an action to a tool family** (for example a new `action` of `git_query`):

1. In the family's `<family>-tools.ts` (`apps/toolhost/src/mcp/<family>/`, or next to the family in
   `apps/core/src/`), add a line for it in the tool's `description` (the text the model reads: what
   it does, which arguments it uses).
2. In the family's `*-arguments-schema.ts`, add the value to the `choice(...)` of `action` and any
   new argument with its default and its `.describe(...)`. Copy the same change into the golden:
   the diff of that file is what the model will read differently. The `office` family has no schema
   of its own: its JSON file is what is served, and its arguments reach the engine
   (`packages/office`) as they come.
3. Implement the action in the family's code, with the tool's usual `ok` / `err` envelopes.
4. If the capability needs a word in the system head, update `apps/core/systems/FRAGMENT_<X>.md`
   (English, no emoji).
5. Tests: a row in the family's recording (`apps/toolhost/test/vecteurs/<family>.json`) or a
   test of the new action; `tool-arguments-agreement.test.ts` passes when the published
   definition and the golden agree; update the expected tool list or count in the family test if
   it changed.
   Describe the added rows in the pull request.

## Environment

Run every suite with a throwaway security journal and vault key, never the
machine's own:

```bash
export ELPIS_AUDIT_DIR=$(mktemp -d) ELPIS_AUDIT_KEY_PATH=/nonexistent
export ELPIS_VAULT_KEY_PATH=$(mktemp)
head -c 32 /dev/urandom | base64 > "$ELPIS_VAULT_KEY_PATH"
```

- `ELPIS_PYTHON`: the repository venv (`venv/bin/python`, used when present)
  with `requirements.txt` and `requirements-dev.txt`. Tests run the
  real sandbox agent with it, and the ruff cases need it.
- PostgreSQL tests run only with `ELPIS_TEST_PG`:

  ```bash
  docker run -d --name elpis-test-pg -e POSTGRES_USER=elpis -e POSTGRES_PASSWORD=elpis \
    -e POSTGRES_DB=elpis -p 55491:5432 postgres:17-alpine
  export ELPIS_TEST_PG=postgres://elpis:elpis@127.0.0.1:55491/elpis
  ```

  The Python installer tests that use it also need the core bundle
  (`npm run build -w @elpis/core`).

- Tests that need the sandbox Docker image, a real LLM or Chromium skip
  themselves when it is missing.
- The trial of the sandbox network in a real container
  (`packages/sandbox/test/egress-e2e.test.ts`) runs only with
  `ELPIS_TEST_SANDBOX_NETWORK=1` (Docker, image `elpis/sandbox:1.8.1`); that of the paths closed
  to the assistant (`apps/toolhost/test/closed-e2e.test.ts`), with `ELPIS_TEST_SANDBOX_CLOSED=1`.

## Vitest

```bash
npx vitest run                                    # all projects
npx vitest run --project core                     # core only (apps/core)
npx vitest run --project toolhost                 # tool host only
npx vitest run --project common --project db      # shared packages, one --project per package
npx vitest run --project web                      # frontend
```

`vitest.config.mts` declares one project per workspace folder (`apps/*`, `packages/*`; the project name is the folder name) plus `web`; `vitest.global-setup.mts` points
the MCP directory, temporary files and journal of a run to a temporary
folder; `vitest.work-guard.mts` fails any test where host code touches a
sandbox `/work`.

## Browser service

```bash
npm ci --prefix services/browser   # once: Express, Playwright
npm run build:browser             # the integration tests start dist/main.mjs
cd services/browser
node --test 'test/**/*.test.ts'
```

The tests are TypeScript run directly by Node 24 (type stripping, no build
step): they stay on `node:test`, the runner they were written for, rather
than Vitest. The unit tests import `src/*.ts`; the sources therefore import
each other with the `.ts` extension (`allowImportingTsExtensions` in
`services/browser/tsconfig.json`). `npm run typecheck` and `npm run lint`
cover them.

The `*.integration.test.ts` files start the built service
(`services/browser/dist/main.mjs`, rebuild it after a change) on a Unix
socket in a temporary folder, with a token, as the tool host does in a sandbox, and
drive the Chromium headless shell (`npx playwright install
chromium-headless-shell`, or `PLAYWRIGHT_BROWSERS_PATH`). The end-to-end run of the browser in a real
sandbox (`apps/toolhost/test/browser-sandbox-e2e.test.ts`: container, service, secret
relay, core) runs only with `ELPIS_TEST_SANDBOX_BROWSER=1` (Docker, image
`elpis/sandbox:1.8.1`, headless shell).

## Help clips

The clips of the user guide (`docs/media/help/<language>/*.webm`, one per feature,
shown by the help window) are recorded, not edited by hand. Each one is a scenario of
`tests/frontend/clips/scenes/*.mjs` played by Playwright against a throwaway
instance of the real core with the scripted model (`tests/frontend/lib/core-reel.mjs`),
captured frame by frame and encoded by `ffmpeg` (VP9, 960×600, 12 fps, no audio).
The same scenario plays in every language of the guide: it reads the labels it clicks and
the texts it types from the catalogues and from the texts of its scene.

```bash
ELPIS_NODE_MODULES=$PWD/services/browser/node_modules \
  node tests/frontend/clips/record.mjs [scene-or-clip-filter] [--lang=fr,en] [--folder=/tmp/trial]
node tests/frontend/clips/contact-sheet.mjs sheet.png clip.webm… [--frames=4] [--width=480]
```

The runner fails when a clip exceeds its budget: 5 s for one gesture (up to 12 s
for a scenario that declares a chain of actions through `max`), 120 KB per clip,
3 MB per language. It needs the core and the frontend built, the Chromium
headless shell and `ffmpeg`/`ffprobe` with `libvpx-vp9`. Re-record in every language after a
change of the interface a clip shows; a clip is referenced from each guide by a paragraph
holding only its link, and `apps/frontend/test/settings/help-render.test.ts` checks
that guides and folders agree.

## Python

```bash
venv/bin/pip install -r requirements.txt -r requirements-dev.txt
venv/bin/pytest            # parallel (-n auto, pytest-xdist)
venv/bin/pytest -n0 tests/deploy
```

`tests/conftest.py` points the configuration, data and LLM engine of a run
to temporary values. Use the venv's `pytest`: `-n auto` needs
`pytest-xdist`.
