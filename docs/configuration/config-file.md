# Configuration

## `config.json` file

`config.json`, **at the repository root** (path overridable with
`APP_CONFIG_PATH`), is the instance configuration. It is **not versioned**:
the repository contains only an example.

> Elpis reads no other location. A `config.json` left in `shared_infra/` by a
> development version from before 0.0.1 must be moved to the root: a file that cannot
> be found is read as `{}` **without an error**, and the instance would restart with a
> new session secret (sessions invalidated), no TLS.

Sections:

| Section | Contents |
|---|---|
| `llama` | `engine`, `url` (server base) or `ip`/`port`, `api_key`, `model`, timeouts, retries, `n_ctx`, `max_tool_iterations`, `tool_timeout_s`, `thinking_budget_tokens`, `max_tokens_chat`/`max_tokens_thinking`, `thinking_output_uncapped`, `think_resume_max`/`think_resume_total_tokens` |
| `mcp` | `tools_cache_ttl_sec`, `local_url`/`local_host`/`local_port`/`local_transport` |
| `app` | `session_secret`, `max_recent_chats`, `enable_model_selector`, `sandbox_quota_mb`, `max_upload_mb`, `system_prompts.*` paths, `cors_origins` (origins allowed to call main from a browser with its cookies, read at startup; the console ignores it and answers no cross-origin request) |
| `llm` | `max_requests_per_user` (simultaneous engine requests per account: conversations, subagents, routines and `/compact` together; the surplus waits, interactive calls first; `0`, the default: no cap; re-read live; Admin console › Connections, engine card), `compression.*`, `compaction.*`, `prune.*`, `task.*` (subagents), `debug.*`, `allowed_provider_types`, `ctx_image_token_cost` |
| `agents` | Subagents (`task`), specific to the TS core, re-read live and written only by `POST /api/admin/agents` (Admin console › Sandbox › Subagents; the raw editor and field-by-field writes do not write it): `read_only.defaults.<type>` (read-only by default; `explore` and `web` true, the others false: a `web` agent keeps its whole browser, only writes to the sandbox are removed; the value written by the console, or set by the account for its agent, wins), `read_only.forced.<type>` (enforced: neither the account nor the main agent can lift it; false by default), `max_tasks_per_turn` (at most this many `task` launches per main-agent turn, 1 to 100, default 12; a resume by `task_id` does not count, and is limited to 3 per agent and per turn) and `max_child_tokens_per_turn` (cumulative input + output tokens of a turn's children at most, those still running counted at best from the usage already known, `0` or 10,000 to 50,000,000, default `0`: no cap) — beyond it, a new launch is refused before it starts (`task_budget_exhausted`, with `fix`), children already launched continue; applies to the chat (a routine has no subagents), re-read on every launch, never announced in the description of `task`. `thinking.defaults.<type>` (thinking: `off`, `on` or `inherit` = that of the main agent's turn; `implement` and `verify` `on`, `explore`, `web` and `pr` `off`, `custom` `inherit`), `thinking_budget_tokens` (thinking budget of a subagent, 512 to 131072, default `llama.thinking_budget_tokens`, see [Subagent thinking](subagents.md#subagent-thinking-agentsthinking)). `background_timeout_s` (timeout of a background subagent, 300 to 21,600 s, default 3600: its `max_seconds` is bounded by it and the clean finish — soft deadline, report — is measured against it as for a synchronous launch, which `llm.task.child_timeout_s` bounds), `user_browser_session_allowed` (true by default; a value that is not a boolean closes it; false: no subagent receives the account's web session, even if set to "My web session" in the Agents page, Admin console › Sandbox › Subagents › Browser); a background launch counts toward `max_tasks_per_turn` and its tokens toward `max_child_tokens_per_turn` of the turn that launches it, as long as that turn runs. Types: `explore`, `implement`, `verify`, `web`, `pr` and `custom` (all personal agents). Effective read-only = enforced, OR requested by `task(read_only=true)`, OR the account's checkbox (if set, otherwise the default). An unreadable or out-of-range value falls back to its default |
| `memory` | `enabled`, `memory_char_limit`, `user_char_limit` |
| `skills` | `index_budget`, `char_budget` |
| `executors` | `image` (third-party image only; without it, the one of the release; it must provide `/bin/sh`, `setpriv` and, for allowlist profiles and open profiles with a protection, `iptables` with `iptables-restore`, and `ip6tables` unless the kernel has no IPv6: Elpis starts every sandbox with its own startup script, `services/sandbox-agent/demarrage.sh`, mounted read-only), `limits.*`, `exec_user`, `force_user_docker`, `idle_kill_hours`, `runtime`, `extra_run_args` (allowed options only: `--shm-size`, `--ulimit` for `nofile`, `stack` and `memlock`, `--add-host`, `--dns*`, `--gpus`, `--cpuset-cpus`, `--cpu-shares` / `-c`, `--hostname`, `--storage-opt`, `--env NAME=value` except `PATH`, `HOME`, `ENV`, `BASH_ENV` and the `LD_*`, `ELPIS_*`, `XTABLES_*`, `IPTABLES_*`, `IP6TABLES_*`, `MALLOC_*`, `GCONV_PATH`, `LOCPATH`, `NLSPATH`, `GLIBC_TUNABLES` variables, labels outside `elpis.*`, and read-only bind mounts of an existing host folder onto `/mnt/<name>` — `--volume /data/x:/mnt/x:ro` or `--mount type=bind,source=/data/x,target=/mnt/x,readonly` — outside `/home`, `/var`, `/opt`, `/tmp`, system folders, the container daemon and Elpis's data, its path made of letters, digits and `. _ @ + -`, its parent folders owned by root and writable by no other account (checked on disk when the console saves and each time a sandbox is created; a mount that fails the check is left out, with a warning in the server journal); at most 32 options of 200 characters each; the rest is refused by the console and ignored, with a warning, when read; changing these rules recreates the containers), `allow_sudo` (`true` by default: `sudo` works in the sandboxes whose network is not filtered; `false`, or any value other than `true`: every sandbox is hardened — `no-new-privileges`, seven capabilities, read-only root filesystem, `/tmp` in memory — and `exec_user` cannot be root; an allowlist profile is always hardened, and a hardened sandbox never runs as root: a root `exec_user` gives way to the image user there; after a change, running containers are checked again at their next use, stopped at tool host start when they should be hardened, and listed by the console to be recreated), `network_profiles[]` (an allowlist profile takes IPv4 addresses and IPv4 networks only, as do its DNS resolvers, which are reachable on port 53 only; without `ports`, every port and protocol to its destinations is open, and with `ports`, only TCP to those ports; an entry that is not IPv4 is refused by the console and ignored when read; a domain's addresses are pinned at creation, except loopback, link-local, multicast, cloud metadata and the host's own addresses and container networks unless the profile's addresses cover them (left out with a warning in the server journal); when no destination is left, for instance because no domain resolves or no port of the list is valid, the sandbox starts with its network closed; an open profile (`bridge`) takes `block_metadata`, `block_lan` and `block_host`, each `true` or `false`: they refuse 169.254.0.0/16 and the other metadata addresses of the main providers, the private, shared, link-local, multicast and reserved ranges, and the host's IPv4 addresses with broadcast and multicast, read again before each use; a ticked protection makes the profile's sandboxes hardened, and the browser relay applies it too; every profile also takes `git_access`: `all` (default, also when `null`), `servers` with `git_servers`, a list of `host[:port]` or `host[:port]/organization` entries, the host compared without case and the organization path with it, a default port (443 for HTTPS, 80 for HTTP) matching whether written or not, or `accounts`, the repositories covered by each user's verified Git accounts (exact case for a generic Git service); `servers` with an empty list refuses every repository, so that with `mode: none` nothing leaves the sandbox over the network, mounts added through `extra_run_args` aside; it bounds what the Git relay reaches and the pull requests Elpis opens, not the network of an open profile; a Git account on a server outside `servers` is refused; the Git relay also applies `block_metadata`, `block_lan` and `block_host`, with no IPv6 when one is ticked; only the chosen servers escape `block_lan` and `block_host`, never `block_metadata`), `jobs.*` (background tasks), `disk.warn_pct` / `disk.refuse_pct` (sandbox disk space in %, 85 and 97 by default, re-read live: warning from the tools that write, then refusal of writes and of new tasks; Admin console › Sandbox › Limits & policy) |
| `security` | `password_policy.*`, `session.*` (cookie, `max_age_sec`, `same_site`, `https_only`, `global_min_ts`), `https.*` (`enabled`, ports, `ca_file`), `listen` (`local` \| `lan`, see [Listening](startup.md#listening-securitylisten)), `csp` (`enforce` \| `report-only` \| `off`, see [CSP](startup.md#content-security-policy-securitycsp)), `audit.*` (security journal: `retention_days`, `hold`, `hold_reason`, `forwarding_expected`, see [Security journal](startup.md#security-journal-securityaudit)) — ⚠ `https.*` + `listen` + `session.https_only` + `session.global_min_ts` + `audit.*` belong to their own endpoints, the raw editor does not write them |
| `vision` / `desktop` | Annotation endpoint, format, model, passes; desktop targets, scopes, budgets |
| `maintenance` | Retention, run time |
| `backup` | `include_audit` (security journal in the full backups, `true` by default), `remote.*` (scheduled upload, Admin console › System › Data); `remote.include_audit` (`false` by default) adds the journal to that upload. See [Security journal](startup.md#security-journal-securityaudit) |
| `features` | Global flags (`office_preview`); a feature in beta (`features.<id>`) is available to the accounts unless set to `false` (see [beta features](../frontend.md#beta-features)) |
| `welcome` / `app_info` / `login_page` | Branding (edited from the admin console); `app_info.name` is the name of the application and of the assistant, `app_info.logo_b64` is its logo and the assistant's avatar, for all accounts |
| `i18n` | `default_language` (default `fr`: a code of `packages/i18n/languages.json` other than a pseudo-language, in any case; language of the sign-in page and of the accounts that chose none; an unknown code falls back to the default), `preview` (default `false`: also offers the languages whose translation is not finished; the `en-XA` pseudo-language is never offered, the tests use it). Live; sent to the browser by `/api/public-config`. Set from Admin console › Instance › Language; each account chooses its own language in Settings › Language (and in the console's account menu) |
| `skins` | `enabled` (`{id: boolean}`, re-read live: a built-in that is absent takes its value from `apps/frontend/css/skins/skins.json`, Kiki disabled; an imported skin that is absent is disabled; Ardoise and the default skin stay active), `default` (default `elpis`: skin of accounts with no choice or whose skin was disabled). Set from Admin console › System › Appearance; the folder is included in full backups |
| `voice` | Voice engine — `enabled`, then two independent sub-blocks: `stt.*` (address, `format` among `whisper.cpp`/`openai`/`llama-audio`, language, vocabulary, `logprob_min`, caps) and `tts.*` (address, `format`, voice, speed, caps). Coercion and bounds in `apps/core/src/voice/config.ts`, re-read on EVERY call |
| `image` | Image generation — `enabled`, `provider` (`sdcpp` \| `openai`), `url`, `model`, `verify`, `ca_pem`, `timeout_sec`, `max_concurrent`, `max_n`, `max_side`, `default_side`, `size_policy` (`free` \| `fixed`) + `sizes`, `edit_mode` (`init` \| `ref`), `keep_per_user`, `groups`, `tool_max_calls`, `enhance_enabled`. The API key is in the secrets vault, not here: a former `api_key_enc` is moved there at startup, then removed (also from `config.json.bak`). See [Image generation](image-generation.md#image-generation) |
| `video` | Video engine of the Studio (sd-server in video mode) — `enabled`, `url`, `verify`, `ca_pem`, `timeout_sec` (default 3600, 60 to 14400), `max_side` (default 1280), `max_seconds` (default 5, 1 to 30). Accounts, rewriting and retention follow `image`. See [image generation](image-generation.md#video) |

<a id="data-folders"></a>**Data folders.** Their paths are set in `.env` only (`APP_DB_PATH`, `APP_MEMORY_DIR`,
`APP_SANDBOX_DIR`, `APP_SKILLS_DIR`, `APP_USER_SKILLS_DIR`, `APP_SKINS_DIR`, `APP_OFFICE_CACHE_DIR`: see
[Environment variables](environment-variables.md)). Their former keys (`app.db_path`, `app.memory_dir`,
`app.sandbox_dir`, `skills.dir`, `skills.user_dir`, `skins.dir`, `office_preview.cache_dir`) are still read until
0.5.0 when the variable is unset, with a warning in the journal; `./elpis start`, `./elpis configure` and the
installer move them to `.env`.

## Adding a configuration setting

For a key of `config.json` (an instance setting an administrator edits). A setting of one
account is another path: `apps/core/src/accounts/reglages.ts` and `packages/contracts/src/rest/reglages.ts`.

1. **Schema.** Declare the key in `packages/config/src/config-file-schema.ts`, in its section's
   object: the forms it accepts, its default, and (`failClosed`) the value a protection takes
   when the written one does not read. Read it through `configFile()` (typed view) or `configView()`
   (`packages/config/src/vivant.ts`), never from the raw file.
2. **Reading.** Read it where it is used, inside the function that needs it. A key read once
   at module load or at start is *restart-required*; the lint rule `elpis/reglages-vifs`
   refuses a hot-reloaded key frozen into a constant at import.
3. **Writing.** Nothing to add for a key edited by the raw editor or field by field:
   `PATCH /api/admin/config` (`apps/core/src/admin/routes-config.ts`) takes any dotted path, up
   to 200 changes. A section written by its own endpoint (`security.https`, `security.listen`,
   `security.audit`, `agents`, `auth`, `database`...) is listed in `OWNED_PATHS`
   (`apps/core/src/admin/config.ts`): add the key to that endpoint, not to the PATCH.
4. **Frontend defaults.** If the admin form shows it, add its type in
   `apps/frontend/src/features/admin/types.ts`, its default in `apps/frontend/src/features/admin/config.ts`
   (`completer(section(c, "<section>"), { <key>: <default> })`), and the control in the
   admin page that owns it.
5. **Public configuration.** Only if the browser needs the value before sign-in: add it to
   `configPublique` (`apps/core/src/web/routes.ts`, `/api/public-config`). Anything else stays
   server side; `/api/config` of an account carries only `welcome`, `app_info` and `login_page`.
6. **`config.example.json`.** Add the key with its default when an installation should see it
   (`deploy/configure.py` starts from that file).
7. **Docs.** Describe it in the table above (section, meaning, default, bounds), and in the
   page of its area under `docs/configuration/` when it has one.
8. **Live or restart-required.** A key read at use is live; one read at start appears in the
   console as "Restart required" (`apps/core/src/events/redemarrage.ts`, `restartPaths`).
   State which in the docs line.
9. **Tests.** The accepted and refused forms and the default in
   `packages/config/test/config-file-schema.test.ts`; a live re-read in
   `packages/config/test/vivant.test.ts`; the reader that uses the key in its own test
   (`apps/core/test/characterization/config-file-readers.test.ts` is the model).
