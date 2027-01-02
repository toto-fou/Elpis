<p align="center">
  <img src="apps/frontend/elpis-256.png" alt="Elpis logo" width="128">
</p>

<h1 align="center">Elpis</h1>

<p align="center">
  <strong>A self-hosted agentic engineering workspace for teams sharing local LLM infrastructure.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://github.com/toto-fou/Elpis/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/toto-fou/Elpis?label=release"></a>
  <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-core-3178C6?logo=typescript&logoColor=white">
  <img alt="Debian 12/13, Ubuntu 24.04" src="https://img.shields.io/badge/Debian%2012%2F13%20%C2%B7%20Ubuntu%2024.04-amd64-A81D33?logo=debian&logoColor=white">
</p>

<p align="center">
  <b>English</b> · <a href="README_FR.md">Français</a>
</p>

<p align="center">
  <img src="docs/media/elpis-demo.gif" alt="Elpis demo: the agent charts a latency regression, then fixes it live in the sandbox editor and runs the tests" width="100%">
</p>

> **From Elpis to Olivia.** A new instance now opens with the **Olivia** skin: a new
> name, logo and mascot on screen. This is a first draft of a gradual rebranding.
> For now the project, the repository, the commands (`./elpis`) and the settings keep
> the name Elpis, and the Elpis skin stays available in the admin console.

Elpis brings everything you need to work on code with an agent onto your own
server:

- **Agentic chat**: tools (files, shell, Git, browser, Office documents,
  charts), subagents, long-term memory, skills, external MCP servers.
- **Code editor**: Monaco, a Docker sandbox per user, terminal, built-in Git,
  previews (HTML, PDF, Office, the web applications you run).
- **Network under control**: a profile says what each sandbox may reach;
  `/sandbox` changes it from the chat, unless the administrator imposes one.
- **Approvals** (beta): the agent asks before it reaches your local network,
  pushes with Git or opens a sensitive file, and your own rules can ask or
  forbid. Off until each account turns them on.
- **Projects** (beta): chats that share instructions, a memory and a folder.
- **Routines**: scheduled or webhook-triggered tasks.
- **Administration**: users and groups, LLM connectors, sandboxes, backups,
  metrics.
- **SSO (OpenID Connect)**: single sign-on through an OpenID Connect provider,
  off by default ([guide](docs/sso-oidc.md)).

The core is written in TypeScript and runs on Node.js 24. It talks to
`llama-server` (llama.cpp) or any OpenAI-compatible endpoint. The interface
is available in English and French.

## Why Elpis

- **One Docker sandbox per user**, with quotas: the agent edits, runs the
  tests and commits in a real environment, isolated from everyone else's.
- **A durable agent runtime**: cross-process locks, cancellation, resuming a
  detached run, saving without overwriting.
- **Shared local inference**: llama.cpp, vLLM or SGLang serve several users on
  the same GPUs, each engine managing its own concurrency; a per-account cap
  keeps one account from taking every request.
- **Editor, Git and terminal in the same sandbox** as the agent: what it does
  can be reviewed, tested and fixed in one place.
- **An admin console**: accounts, connectors, sandboxes, database, backups,
  metrics.

Where a general-purpose LLM chat stops at the conversation, Elpis targets
work on code, with an execution environment per user and shared inference.
What comes next: [ROADMAP.md](ROADMAP.md).

## Architecture

```mermaid
flowchart LR
    you([Your browser]) --> main["<b>main</b> :8001<br/>chat, editor, routines"]
    you --> admin["<b>admin</b> :8002<br/>console"]
    main --> llm["<b>LLM engine</b><br/>llama-server or<br/>OpenAI-compatible"]
    main & admin --> db[("SQLite or<br/>PostgreSQL")]
    main & admin --> host["<b>toolhost</b> :8765<br/>tools, network rules"]
    subgraph docker["Docker"]
        box["<b>sandbox</b>, one per user<br/>files, shell, Git, browser<br/>no network card"]
        proxy["<b>network proxy</b><br/>no secret, no Docker"]
    end
    host --> box
    box -- "commands" --> proxy
    proxy -. "allowed?" .-> host
    proxy --> net([LAN, internet])
    host -- "browser, Git" --> net
```

- **main** and **admin** are two processes of the same TypeScript core
  (Node.js 24, Fastify).
- **toolhost**, also in TypeScript, runs the tools. It alone drives Docker, and
  it judges each connection of a sandbox.
- A **sandbox** has no network card. Its commands go out through the
  **proxy**, a container apart that asks the tool host about each destination;
  the browser and Git go out through the tool host, under the same rules.

Still in Python: the agent and the network forwarder inside each sandbox, the
installation wizard, the local text-to-speech server and the desktop agent
(both optional). More: [ARCHITECTURE.md](ARCHITECTURE.md) for the map of the
code, [docs/architecture.md](docs/architecture.md) for the diagrams.

## Security

Each user's container is the security boundary. The server never reads or
writes a sandbox's content directly: files, editor, archives and Git go
through an agent running inside the container, as the sandbox user (Git
network traffic goes through a relay on the host, which adds the
credentials). A container has no network of its own: each connection is judged
on the host, under the network profile of the account, and what no rule allows
is refused. The tool host's account controls Docker: give Elpis a dedicated
machine or VM. Threat model and reporting: [SECURITY.md](SECURITY.md).

By default, a non-admin account cannot connect any cloud provider
(Anthropic, OpenAI, Mistral…) with its own key: it uses the instance's
engine and the connectors shared by the administrator. The administrator
opens the chosen providers in Admin console › Users › Groups and rights ›
Personal key (`llm.allowed_provider_types`,
[docs/configuration.md](docs/configuration/llm-engine.md#cloud-providers-for-accounts-llmallowed_provider_types)).

## Requirements

- Debian 12/13 or Ubuntu 24.04 (amd64), with `sudo` (or run as root). Debian 13 is the
  reference.
- `git` to clone the repository (`sudo apt install git`), or the archive of
  the release you want.
- An inference engine: `llama-server` (llama.cpp) or any
  **OpenAI-compatible** server (vLLM, Ollama, LM Studio…), or a remote
  provider.

`install.sh` takes care of the rest: the OS packages through apt (Python,
fonts, Docker, Caddy, PostgreSQL depending on the
components you pick), Node.js 24 in `node/`, and what follows.

## Installation

```bash
git clone https://github.com/toto-fou/Elpis.git elpis && cd elpis    # 1
./install.sh                                   # 2
```

On a first installation, `./install.sh` first asks for the mode, wherever the clone is:
**Standard installation** (recommended): Elpis starts with the machine, as systemd services
each under its own system account ([docs/operations.md](docs/operations/service-accounts.md#service-accounts));
a clone those accounts cannot reach, such as one in a home folder, is moved to `/opt/elpis`
first, and the installation goes on from there. **Trial in this folder**: `./elpis start` when
you want it, under your account, no automatic start. Without questions, `--standard` does the
same as the first choice.

`install.sh` asks for sudo right away (once, kept alive during the
installation), installs the system base if it is missing, then opens a
**paged wizard** in the terminal: all the questions first, a summary, then
the installation runs with no further questions. The wizard's screen stays
until the end and follows the installation: its steps, a progress bar, the
time spent and the last lines of the current step. When it ends, the steps
and the summary stay in the terminal; on a failure, the failed step, its last
lines and the path of the installation log. The full output goes to that log
(`/var/log/elpis-install.log` under root, otherwise `logs/install.log`, or `.install.log`
with one account per service or a separate data folder). With
`--plain`, `--yes` or no terminal, the output scrolls as plain text instead.

On the system side, it installs with `apt-get` (no questions, `apt-get update`
first) the packages from [deploy/apt-prerequisites.txt](deploy/apt-prerequisites.txt)
that are missing:

- the **base**, before the wizard, which runs in Python: `python3`,
  `python3-venv`, `git`, `curl`, `ca-certificates`, `openssl`;
- after the summary, which lists them, the **fonts** of Office previews and
  PDFs, and the **groups for the chosen components**: Docker (`docker.io`) for the sandbox,
  Caddy for HTTPS, PostgreSQL for a local database, `build-essential` to
  build the tool host (without an offline package). With the sandbox, the
  application account joins the `docker` group, except with `--service`, where
  only the tool host's service account gets it.

Offline, apt goes through the LAN mirror or the OS media. Without admin
rights, or if apt fails, `install.sh` stops with the list of missing
packages and the apt command to run. `--no-apt` checks the packages without
installing them (same stop if any is missing); `--skip-system` neither
checks nor installs them (other systems: install the equivalent of the
file). `./install.sh --dry-run` shows everything it would do, with no
questions, no sudo and nothing written.

It then installs, in the repository folder and under the application
account:

- `node/`: Node.js 24.21, the official nodejs.org archive checked against
  its SHA-256 (pinned in `deploy/node/node.env`) and kept without npm, npx or
  corepack;
- the bundles of the core (`apps/core/dist`), the tool host
  (`apps/toolhost/dist`) and the interface (`apps/frontend/dist`), built with
  `npm ci` then `npm run build` using the archive's npm, removed afterwards;
- `venv/`: the Python environment for the configuration and the
  installer (`requirements.txt`);
- the browser service (`services/browser/`: `npm ci`, its bundle
  `services/browser/dist`, and the Chromium headless shell through
  Playwright), which runs inside each sandbox, the sandbox Docker image, then the database and the
  configuration.

An **online** installation needs access to: nodejs.org (Node.js), the npm
registry (dependencies of the core, the interface and the browser), PyPI
(venv) and the Playwright CDN (Chromium). Building the
sandbox image also pulls the `debian:bookworm-slim` image from Docker Hub,
packages from the Debian mirrors and PyPI, and tools published on GitHub and
download.mozilla.org (Firefox ESR). A server **without internet access** is
installed from a package prepared on a connected machine:
[docs/operations.md](docs/operations/offline-install.md#installing-an-offline-server),
"Installing an offline server".

| Page | Content |
|---|---|
| Language | interface language; each account can choose its own |
| Components | driven browser, Caddy (HTTPS); sandbox image (built, pulled from a registry, none) |
| Database | SQLite, PostgreSQL set up on the machine, or an existing PostgreSQL server (host, port, credentials, TLS) |
| LLM | server type, address (probed), model picked among the advertised ones, optional cloud provider |
| Access | plain HTTP, HTTPS with a local certificate or Let's Encrypt; listening (this server only, the default, or the local network); host name |
| Voice · Admin | addresses of your voice servers, if any; admin account |
| Summary | everything that will be done; startup (systemd services, now, later) |

Keyboard: ↑↓ to move, Space toggles, Enter confirms and moves on, Tab
switches pages, Esc quits without changing anything. An answer disables what
it makes useless: no Caddy, no HTTPS; local database, nothing to type;
no admin rights, nothing that needs them. The
database is set up and **tested** right after the Python environment: a
failure stops the installation (or offers to retry, edit, or use SQLite).
`sudo ./install.sh` works too: the application then runs under the account
that ran sudo, never as root. As root without sudo (minimal Debian), it runs
under the owner of the repository, or, for a clone made as root, under the account
that opened the session before `su -`; after a direct root login, name it
(`ELPIS_USER=name ./install.sh`).

Then open `http://<server>:8001` (or `https://<server>/` with HTTPS) and sign
in with the admin account. Without HTTPS, a fresh installation only listens
on `127.0.0.1`: `http://127.0.0.1:8001` from the server, or
`./elpis configure --listen lan` to open it to the local network (plain
HTTP).

Each step is also available on its own:

```bash
./elpis configure              # review the configuration (current values offered)
sudo ./elpis service install   # systemd services
./elpis start | stop | status | logs [service] | doctor
./elpis backup | upgrade       # backup, upgrade (docs/operations.md)
./elpis db info | check | transfer | use       # database
./elpis data-dir | sandbox-dir [FOLDER]        # data or sandboxes folder: print it, or move it there
```

**Without questions** (automation, CI): every question has its option.

```bash
./install.sh --yes --standard -- \
    --llm-url http://gpu.example.lan:8080 --admin-user admin
# admin password: ELPIS_CFG_ADMIN_PASSWORD=… (otherwise generated and shown once)
```

| `install.sh` option | Effect |
|---|---|
| `--yes` | no questions (defaults + options) |
| `--plain` | line-by-line questions, without the paged wizard |
| `--dry-run` | prints, in order, what would be done, with no questions, no sudo and nothing written; non-zero exit code if the installation would stop |
| `--with-caddy` / `--no-caddy` | Caddy HTTPS front end (`caddy` package installed by apt, then configured) |
| `--no-browser` | without the browser service |
| `--sandbox build\|pull\|none`, `--pull IMAGE` | sandbox image built, pulled, or none |
| `--db sqlite\|postgres-local\|external` | database: SQLite file (default), PostgreSQL set up on the machine (`postgresql` package installed by apt), or an existing PostgreSQL server |
| `--data-dir <dir>` | data folder outside the code (database, sandboxes, backups), such as `/var/lib/elpis` (to move it later: [Moving the data](docs/configuration/installation.md#moving-data)) |
| `--offline <dir>` | no network, from a package built by `make_release.sh` (apt: LAN mirror or OS media) |
| `--no-apt` | apt packages checked, never installed: if any is missing, the apt command to run, then stop |
| `--skip-system` | apt packages neither checked nor installed (other systems) |
| `--standard` | standard installation: systemd services, one account per service, clone moved to `/opt/elpis` if those accounts cannot reach it |
| `--service` / `--start` / `--no-start` | startup after installation (`--service` never moves the clone: it stops if the service accounts cannot reach it) |
| `-- <options>` | passed to `./elpis configure` (`./elpis configure --help`) |

## Documentation

These documents are in English; the user guide and the administration guide
also exist in French.

**Use**

- [User guide](docs/user-guide.md) ([French](docs/fr/user-guide.md))

**Administer**

- [Administration guide](docs/admin-guide.md) ([French](docs/fr/admin-guide.md))
- [Installation and configuration](docs/configuration.md)
- [Operations](docs/operations.md): offline installation, upgrades,
  rolling back to the Python version (tag `python-final`), backups,
  monitoring
- [OpenID Connect single sign-on (SSO)](docs/sso-oidc.md)

**Understand and contribute**

- [ARCHITECTURE.md](ARCHITECTURE.md): map of the code (processes, packages,
  invariants)
- [Architecture, API, subsystems](docs/architecture.md): the diagrams, and one
  page per domain
- [Sandbox and its network](docs/sandbox.md) ·
  [Sandbox gateway](docs/sandbox-gateway.md) · [Tools](docs/tools.md) ·
  [Token counters](docs/token-counters.md)
- [PRODUCT.md](PRODUCT.md) · [DESIGN.md](DESIGN.md): audience, principles,
  visual system
- [AGENTS.md](AGENTS.md): instructions for coding agents (commands,
  conventions, pitfalls)
- [Testing](docs/testing.md): the development test kit (`devs/main` only)
- [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](ROADMAP.md)

## Contributing, security, license

- [CONTRIBUTING.md](CONTRIBUTING.md) (DCO sign-off, AI-assisted code) ·
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- Security issue: report it privately, see [SECURITY.md](SECURITY.md).
- **MIT** license ([LICENSE](LICENSE), [NOTICE](NOTICE)). Third-party
  components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Maintainer and copyright holder: [toto-fou](https://github.com/toto-fou)
  ([AUTHORS](AUTHORS)).
