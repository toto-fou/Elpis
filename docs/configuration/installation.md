# Installation

```bash
git clone https://github.com/toto-fou/Elpis.git elpis && cd elpis    # 1
./install.sh                                   # 2: questions, installation, configuration, startup
```

`install.sh` is **guided**: it detects the system (Debian 12/13, Ubuntu
24.04), checks permissions BEFORE asking anything, opens the wizard page by page
(`deploy/wizard.py`, Python standard library only: it runs before the
venv), installs, configures with the wizard's answers, then starts
(systemd services or `./elpis start`). It is idempotent: running it again
redoes only what is missing, and the wizard then picks up the configuration in
place. Everything is logged, except the wizard screens and passwords (written
to the terminal only): under `sudo`, in `/var/log/elpis-install.log`; otherwise
in `logs/install.log`, or `.install.log` at the root of the installation when
`logs/` belongs to the services (one account per service) or the data lives in
another folder. The log is a regular
file of the account that runs the installer, `0600`, in a folder no other
account can write; a link or another file at its place disables it. With one
account per service, `sudo ./install.sh` asks its questions in plain lines
(its wizard would read `config.json`, written by the console) and takes no
decision from `config.json`; the configuration wizard then runs under the
console's account (`./elpis configure`). Questions asked by `./elpis configure` during
an interactive installation, and their answers, go to the terminal only, not to the log.
Everything the installer shows goes through the same filter as `./elpis` (see
docs/operations/service-accounts.md) before the screen and the log.
`./install.sh --dry-run` prints the plan and does nothing.

**Permissions.** From a normal account: `sudo -v` at launch (a single
prompt), with the ticket kept alive for the whole installation. Without sudo: stop,
or continue without anything that needs root (Caddy, local database,
services). With `sudo ./install.sh`: the system
steps run as root, the application (venv, Chromium, configuration,
startup) runs under `ELPIS_USER`, otherwise the account that ran sudo, otherwise
the repository owner, or, for a repository of root, the account that opened the
session (`su -` keeps it) — never as root.

**Wizard.** ↑↓ move, Space check or choose, Enter confirm and
advance, 1-9 direct choice, Tab / Shift+Tab change page, Esc quit without
changing anything. An answer disables the inputs it makes useless (with
the reason shown); a value that has become impossible falls back to the first
possible value (Caddy unchecked: HTTPS goes back to "Direct HTTP"). The LLM
address is probed (`GET /v1/models`) and you pick the model from the announced list.
Answers are stored in a private temporary folder (`install-answers.json`, 0600,
secrets included; never under `user_db/`), deleted at the end. `--plain` keeps the questions as
plain lines; without a terminal (or with `TERM=dumb`), they are plain lines too.

<a id="data-folder"></a>**Data folder.** `user_db/`, `user_sandboxes/`, `user_skills/`, `user_skins/`, `backups/` and
`logs/` live in the data folder: `/var/lib/elpis` for a new installation under systemd units, the code folder for a
trial, or the folder given with `--data-dir`. `ELPIS_DATA_DIR` is written in `.env`, the only place `./elpis` reads it
from; `./elpis data-dir` prints the folder in use. The folder is `/var/lib/elpis` or an empty one kept for Elpis
alone, outside the code. When `user_db/` is not found there (disk not mounted, for example), `./elpis` stops and the
systemd services do not start: never an empty instance. `config.json`, `.env` and `mcp.json` do not move.

<a id="moving-data"></a>**Moving the data.**

- Data still in the code folder: `sudo ./elpis service install` moves them to `/var/lib/elpis`; without systemd
  units, `./elpis data-dir FOLDER` moves them to FOLDER.
- The sandboxes alone, to a larger disk for example: `./elpis sandbox-dir FOLDER`, or `sudo ./elpis sandbox-dir
  FOLDER` under systemd units (the services are stopped first, then `service install` runs again; units of a
  previous version under one account: `sudo ./elpis service install` first). FOLDER is empty
  or absent (a mount point holding only `lost+found` is accepted), outside the code; under systemd units, the folders
  above it let other accounts through (`chmod o+x`, as `/data` created by root does). `APP_SANDBOX_DIR` is written in
  `.env`. `./elpis sandbox-dir` alone prints the folder in use.
- Each account's `/work` keeps its files; the sandbox containers are rebuilt on their next use.
- Nothing moves while Elpis runs without systemd units (`./elpis stop` first), when `.env` names a path inside a
  folder that moves (or a relative data path outside them), when that folder is a link, or when the other disk lacks
  the space; a failure puts everything back.
- From another disk, each folder is copied in full before it is removed: if the removal fails half-way, the copy is
  kept and the warning names what is left to remove.
- On a remote tool host, the sandboxes live in the `sandbox_dir` of its `toolhost.json`.

<a id="env-file"></a>**`.env`.** The first configuration writes it from `.env.example`: the installation settings,
the data folders among them, commented out with their default. The paths of the data folders are set there only
(see [data folders](config-file.md#data-folders)).

**Database.** Prepared (local server) and tested right after the venv,
before the long steps. On failure, `--yes` stops (nothing is configured against
an unreachable database); in interactive mode, you choose between retrying, changing the
settings (back to the Database page), switching to SQLite, or aborting.

| Question (option that answers it) | Default | Effect |
|---|---|---|
| Browser service (`--with-browser`, `--no-browser`) | yes | `npm ci` + Chromium headless shell and ffmpeg (Playwright) |
| Sandbox image (`--sandbox build\|pull\|none`, `--pull IMAGE`) | build | `docker build` of `deploy/docker/sandbox/`, or `docker pull` + tag |
| Database (`--db sqlite\|postgres-local\|external`) | sqlite (first time; unchanged afterwards) | see [Database](#database) |
| Data folder (`--data-dir DIR`) | `/var/lib/elpis` under systemd units, otherwise the code folder | see [Data folder](#data-folder); to move it later: [Moving the data](#moving-data) |
| LibreOffice (`--with-office`, `--no-office`) | yes if already installed | docx/xlsx/pptx previews (LibreOffice nogui + bubblewrap, installed with apt) |
| Caddy (`--with-caddy`, `--no-caddy`) | no | HTTPS front end (`caddy` package installed with apt, then configured by install.sh; see [HTTPS](https.md#https-caddy-front-end)) |
| Configuration (`--configure`, `--no-configure`) | yes (first time) | `./elpis configure` |
| Mode (`--standard`) | asked first (Standard installation, or Trial in this folder) | Standard: Elpis starts with the machine (systemd services, one account per service), clone moved to `/opt/elpis` when those accounts cannot reach it |
| Startup (`--service`, `--start`, `--no-start`) | service | `sudo ./elpis service install` or `./elpis start` |

`--yes` suppresses all questions (defaults + options); pass the options of
`./elpis configure` after `--` (in wizard mode, they pre-fill the pages):

```bash
ELPIS_CFG_ADMIN_PASSWORD='…' ./install.sh --yes --with-caddy --standard -- \
    --llm-url http://gpu.example.lan:8080 --https local
```

Python dependencies: `requirements.txt` (Office engine, configuration and installer, ruff),
`requirements-dev.txt` (tests). Offline: `./install.sh --offline <dir>`
with the package produced by `make_release.sh` (see
[operations.md](../operations/offline-install.md#installing-an-offline-server)).

## `./elpis configure`

With no option, in a terminal: the same page-by-page wizard (without the
Components page), pre-filled with the configuration in place, then applied
without questions. With options (`--yes`, `--llm-url`…) or without a terminal:
`deploy/configure.py` directly, with line-by-line questions. Running `configure` again
regenerates no secret (`--force` starts over from `config.example.json`).
`--answers FILE` applies the wizard's answers; `--check-db` only tests
the connection to the selected database.

| Step | Questions | Written to |
|---|---|---|
| 1. LLM | type (llama.cpp, vLLM, SGLang, other OpenAI-compatible); address, whose port follows the type until an address is entered (8080, 8000, 30000); optional API key (the server's `--api-key`, masked input); probe `GET /v1/models` with the key as Bearer (401: "key rejected"), never `/props?model=`, which would load a model; model chosen from the announced list; recommended launch flags for vLLM and SGLang | `config.json › llama`: `engine`, `url` (server base), `api_key`, `model`; only changed values are rewritten |
| 2. Cloud | provider (Anthropic, OpenAI, Mistral, Groq, OpenRouter, DeepSeek, Moonshot), masked API key, model | **shared** connector in the database, its key in the [secrets vault](environment-variables.md#secrets-vault) as an instance secret (`llm-<provider>-<id>`); when a key is entered, an unavailable vault key stops this step with its cause, and so does running it as root |
| 3. Access | HTTPS: no / local certificate (`install_caddy.sh`) / public domain with Let's Encrypt (`Caddyfile.acme.template`); without HTTPS, listening (`--listen local\|lan`: this server only or local network, see [Listening](startup.md#listening-securitylisten)); access host name; ports already in use are flagged | `security.https`, `security.listen`, `.env` (`MAIN_PUBLIC_URL`, `ADMIN_PUBLIC_URL`) |
| 4. Sandbox | Docker image (presence checked), memory per sandbox | `executors` |
| 5. Voice | activation, whisper-server and elpis-tts URLs (local if installed, token reused) | `voice` |
| 6. Database | engine (SQLite, PostgreSQL), host, port, database, user, password (masked), TLS; connection tested; copy of the data from an existing SQLite database to an empty one | `config.json › database`, `user_db/.db_password` (0600) |
| 7. Admin | name and password (masked, confirmed, 8 characters min.; empty = generated, to change at first sign-in); if accounts exist: password change offered | database `user_db/app.db` |

Generated secrets (0600 files): `.session_secret` next to the database (only when no session
secret is set: `APP_SESSION_SECRET`, `app.session_secret` outside the example values, or a file of
40 characters or more; `--force` regenerates it), `user_db/.local_mcp_token` (tool host,
referenced by `mcp.json`). Each answer can be given as an option
(`./elpis configure --help`) or an `ELPIS_CFG_*` variable (`ELPIS_CFG_ENGINE`,
`ELPIS_CFG_LLM_URL`, `ELPIS_CFG_LLM_API_KEY`, `ELPIS_CFG_CLOUD_API_KEY`,
`ELPIS_CFG_ADMIN_PASSWORD`…); `--yes` asks no questions. Secrets
go through these variables (the wizard passes them this way): an option such as
`--llm-api-key` is visible in the process list. No key appears
in the summary, in the logs (the installer's log masks them) or in `export-sh`.

An existing configuration stays valid as is: without `engine`
(llama.cpp), with `ip` and `port` only, or with a full
`…/v1/chat/completions` URL. `configure` rewrites only what changes; a
new address is written to the server's base (`url`).

## Database

SQLite (file `user_db/app.db`) remains the default and is enough for up to a few
dozen users. PostgreSQL is justified for an existing managed database,
point-in-time backups, replication, or BI on
the telemetry tables. Driver under a permissive license: `pg`
(node-postgres, MIT); the server comes from the OS repositories and is never shipped
with Elpis. MariaDB/MySQL is no longer supported (see
[operations](../operations/upgrading.md#upgrading) for moving off it).

| `install.sh` choice | What is done |
|---|---|
| `sqlite` | nothing to install |
| `postgres-local` | `postgresql` package, `elpis` role and database (UTF-8, `template0`), `unaccent` extension, random password in `user_db/.db_password` (48 hexadecimal digits, read and created through `deploy/droits.py` without following any link; any other content is refused; given to `psql` as a variable on its standard input, never in the SQL text) |
| `external` | `./elpis configure` questions: host, port, database, user, password, TLS of a PostgreSQL server |

Offline (`--offline`), no database server is in the package: only
`sqlite`, `external` or an already installed server are possible.

`database` section of `config.json` (each key can be forced by a
variable, which takes precedence):

| Key | Variable | Default |
|---|---|---|
| `backend` | `APP_DB_BACKEND` | `sqlite` (or `postgres`) |
| `host`, `port` | `APP_DB_HOST`, `APP_DB_PORT` | `127.0.0.1`, 5432 |
| `name`, `user` | `APP_DB_NAME`, `APP_DB_USER` | `elpis` |
| `tls` | `APP_DB_TLS` | `off` (`require`, `verify`) |
| `pool_max`, `timeout` | `APP_DB_POOL_MAX`, `APP_DB_TIMEOUT` | 8 connections per process, 60 s |
| — (password) | `APP_DB_PASSWORD` | file `user_db/.db_password` (0600), never in `config.json` |
| `generation` | — | written by the switch from the admin console |
| `pending` | — | target saved by "Save" without a switch (password in `user_db/.db_password.pending`); the active database is not changed by it, the switch applies it then clears it |

On first startup, an empty database receives the full schema; an existing
database receives its missing tables and columns, then its pending migrations. A PostgreSQL database is always created from this schema:
the migrations it contains are recorded there without being replayed. Only one process at a time lays down the schema (file lock), so
workers can start together.

Operations (`./elpis db …`, served by the core: `apps/core/dist/exploitation.mjs db …`):

```bash
./elpis db info                                   # engine, version, size, schema, pool
./elpis db check postgres://elpis@db.lan:5432/elpis
./elpis db transfer --to postgres://elpis@db.lan:5432/elpis --dry-run
./elpis db transfer --to postgres://elpis@db.lan:5432/elpis   # copy to an EMPTY database
./elpis db use sqlite                             # escape hatch if the server goes down
```

With one account per service, these commands run with `sudo` (`sudo ./elpis db info`): they read
the services' configuration and keys, and the password then comes only from `--password-env NAME`,
read from root's environment (`sudo --preserve-env=NAME ./elpis db --password-env NAME check …`).
Otherwise, password: `--password-env VARIABLE_NAME` or masked input. The
transfer copies the tables in foreign-key order, sets aside and counts
orphan rows, resets the identity sequences, checks counts and checksums, and
writes a JSON report. From the console, the **Data** page does the
same with "Migrate and switch" (writes suspended during the copy,
automatic restart) and offers "Back to SQLite".

Backup: outside SQLite, the "database" backup produces a SQLite snapshot
(restorable anywhere). `.db_password` (and `.db_password.pending`) is neither
backed up nor restored. To
restore a server-engine database: go back to SQLite, restore, then
migrate.

`configure` is, with the admin console toggle, the only writer of
`security.https`: it does so at installation, then configures Caddy right
after. If Elpis is already running, restart it afterwards (`./elpis restart` or
`sudo systemctl restart elpis.target`).
