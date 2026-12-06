# Elpis tests (development repository)

[Français](README_FR.md)

This folder, the `test/` folders of the apps and packages (`apps/*/test/`,
`packages/*/test/`, `apps/frontend/test/`, `services/browser/test/`)
and the Vitest and pytest configurations are not published: the public repository
receives the development tree without them. An outside
contributor runs `npm ci`, `npm run typecheck`, `npm run lint` and
`npm run build` there; the maintainers run the full suite here before
merging.

## Full suite

```bash
npm ci                                    # Node >= 24 (.nvmrc)
npm run verifier                          # types, lint, format, web build, Vitest, golden replay
npx vitest run <paths>                    # targeted tests (apps/core, apps/toolhost, packages, frontend)
npx vitest run --project web <paths>      # frontend only (happy-dom)
npx vitest run --project core             # one project per folder of apps/ and packages/: "core" = apps/core only
node tests/frontend/reel/run-all.mjs      # real journeys: real TS core + Chromium, free ports
```

- PostgreSQL: `ELPIS_TEST_PG=postgres://elpis:elpis@127.0.0.1:55491/elpis npm run verifier`
  with a throwaway server
  (`docker run -d --name pg -e POSTGRES_USER=elpis -e POSTGRES_PASSWORD=elpis -e POSTGRES_DB=elpis -p 55491:5432 postgres:17-alpine`).
  Without the variable, the PostgreSQL tests are skipped.
- Tests that need the sandbox Docker image or a real LLM are skipped: this is
  expected.
- Shared, modest machine: prefix heavy commands with `lourd` (a queue), and
  `NODE_OPTIONS=--max-old-space-size=3072` for `npm run verifier`.
- Real journeys: `ELPIS_NODE_MODULES` (the `node_modules` that holds
  Playwright, for example the one of `services/browser`) and
  `PLAYWRIGHT_BROWSERS_PATH`. A screen ported to an SFC gets its journey
  (`tests/frontend/reel/*-reel-verify.mjs`).

## Remaining Python

```bash
venv/bin/pip install -r requirements-dev.txt   # once: pytest, pytest-asyncio, pytest-xdist, mypy, fastapi, httpx
venv/bin/pytest                                # the whole suite, in parallel (-n auto)
venv/bin/pytest -n0 tests/deploy               # serially
venv/bin/pytest -o addopts="" --pdb tests/x.py::test_y
venv/bin/ruff check . && venv/bin/mypy         # lint and types (pyproject.toml)
```

- Always the **venv's pytest**: without `pytest-xdist`, the `-n auto` option of
  `pytest.ini` fails. `LLAMA_IP=127.0.0.1 LLAMA_PORT=1`: no LLM engine.
- Some Python tests read the deployment files
  (`tests/deploy/test_install_bootstrap_contract.py`...):
  a short `TMPDIR` (`mkdir -p /tmp/elpis-v && TMPDIR=/tmp/elpis-v ...`),
  otherwise "AF_UNIX path too long".
- `tests/conftest.py` isolates the suite from the instance: `APP_CONFIG_PATH` points to a
  missing file, `LLAMA_IP`/`LLAMA_PORT` to a closed port, and `ELPIS_AUDIT_DIR`,
  `APP_DB_PATH`, `APP_SANDBOX_DIR`, `APP_FILE_HISTORY_DIR`, `APP_USER_SKILLS_DIR`,
  `SKILLS_LOCK_PATH` and the application journal to a temporary folder: the
  suite writes nothing to `user_db/`, `user_sandboxes/` or `logs/`.
  Never run pytest in the production copy.
- A `swallow` that swallows an `ImportError`, `NameError` or `AttributeError` makes
  the test fail.
- A test does not read the source to look for text in it: it checks a
  behaviour (except the accepted static guards: Tailwind, transitions,
  Python boundary).
- To substitute a dependency: patch the module that **reads** the name.
- The Office engine (`services/office/elpis_office`) is tested directly
  (`tests/office/`, `pythonpath = . services/office` in `pytest.ini`); the worker
  (`python -m elpis_office`) talks on descriptor 3 (`test_office_canal.py`).
- No Python test requires Docker (simulated) or a database server.
- **Deterministic** `parametrize` ids: xdist compares the workers'
  collections.
- `tests/test_frontiere_python.py`: no import of a vanished Python module
  (`llm_core`, `server`, elpis-tools...) from the remaining Python, `deploy/` and the scripts; the list of
  removed files is `tests/frontiere_python_disparus.txt`.

## Recordings and goldens

The rules for changing them and for adding a tool action are in
[docs/testing.md](../docs/testing.md#recordings-and-goldens).

- Goldens of the loop, the chat stream and the payloads (`tests/goldens/`):
  plain JSON, in the form the TypeScript code renders; the tests replay them
  and compare the output value for value (format: `tests/goldens/README.md`, in French).
- Recordings of pure or deterministic functions
  (`packages/.../test/vecteurs/*.json`, `apps/core/test/vecteurs/*.json`): plain
  JSON in the same form, replayed by the neighbouring test with `toEqual`.
- A file that changes is rewritten from the repository root (a test started from a
  sub-folder skips `vitest.config.mts` and its environment settings): the
  diff is read before it is kept. A reorganization of the code must change
  none of them.
- Frozen exception: `apps/core/test/bureau/` still reads `vecteurs/bureau*.json`
  through `apps/core/test/vecteurs-moteur.ts`; both leave with that area.

## Historical front tests and benches

- Front tests: `apps/frontend/test/**` (Vitest, project `web`, direct import of the
  TS modules and mounting of the SFCs) for every new test; what remains is
  `tests/frontend/test_*.js` (CommonJS) and `*-unit.mjs` (ESM), run by
  `tests/frontend/test_js_units.py` (`tests/frontend/lib/harnais.js`).
- Browser tests on a fake server (Playwright, by hand, after
  `npm run build:web`): a pair `tests/frontend/<x>-server.mjs` +
  `<x>-verify.mjs`, recipe at the top of each file, for example
  `PERF_PORT=8940 node tests/frontend/tailwind-server.mjs &` then
  `PERF_PORT=8940 node tests/frontend/tailwind-verify.mjs`.
- Invariants checked by named tests: main/admin separation
  (`apps/core/test/separation-processus.test.ts`), token authority
  (`apps/core/test/context/tokens-autorite.test.ts`), cancellation outside
  events (`apps/core/test/turn/annulation-hors-evenements.test.ts`), stream
  order (`apps/core/test/turn/goldens-flux-route.test.ts`,
  `readme-flux.test.ts`), live settings (`packages/config/test/reglages-vifs.test.ts`),
  `/work` never touched from the host (`vitest.garde-travail.mts`).
