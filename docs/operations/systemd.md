# systemd units

`sudo ./elpis service install` renders the units from the templates in
[`deploy/systemd/`](../../deploy/systemd/) (`elpis-<service>.service`, `elpis.target`)
into `/etc/systemd/system/`, and the runtime folder shared by main, admin and the tool
host (`/run/elpis`: locks, turn journals, markers) into `/etc/tmpfiles.d/elpis.conf`.
`./elpis service print` shows them without installing anything, in the mode `service install` would choose.

Each unit runs without privileges (`NoNewPrivileges=`, empty
`CapabilityBoundingSet=`), with the system read-only (`ProtectSystem=strict`) except
the folders the service writes (`ReadWritePaths=`), a private `/tmp` and `/dev`,
protected kernel settings, modules and logs, and memory and task limits
(`MemoryMax=`, `TasksMax=`). `systemd-analyze security elpis-main` gives the exposure
score of a unit (every unit stays under 5, "OK"). Per service:

- main and admin: no new namespaces either; they write only their state folders (`user_db/`,
  logs, system prompts, skills, skins, RAG store; the sandboxes too under a single account), and
  the console the folder of `config.json` (below): the code of the installation stays read-only.
- toolhost and rag: bubblewrap (Office previews, RAG conversions) needs namespaces and
  a fresh `/proc`, hence no `RestrictNamespaces=`, `ProtectKernelTunables=`,
  `ProtectKernelLogs=`, `ProtectHostname=` (it covers part of `/proc/sys`),
  `RestrictSUIDSGID=` (its filter refuses a call bubblewrap makes) nor `PrivateUsers=`; the tool host keeps umask 022 under a single account, since the
  sandboxes' account reads some of the files it creates (`0027` with one account per service, below).
- qdrant: system call filter, no memory both writable and executable, only its folder
  writable, and reachable on the loopback only (`IPAddressDeny=any`,
  `IPAddressAllow=localhost`): a `qdrant_url` on the machine's LAN address is refused.

`ProtectHome=` is `yes`, or `read-only` when the installation, a data folder, the
services' account or the Playwright browsers sit under `/home`, `/root` or `/run/user`.
To change a limit (a large Qdrant collection, for example), add a drop-in, which
`service install` keeps: `sudo systemctl edit elpis-qdrant`, then

```ini
[Service]
MemoryMax=16G
```

The units are rendered for the paths in force at `service install`. Data folders that may
live outside the installation (`MCP_SERVERS_DIR`, the folder of `app.db_path`, `MEMORY_DIR`,
`USER_SKILLS_DIR`, `SKINS_DIR`, `APP_FILE_HISTORY_DIR`, `office_preview.cache_dir`, and
`backup.remote.dest_path` of the "mounted" connector) are made writable for the services
that write them; after changing one of them, run `sudo ./elpis service install` again (or add
`ReadWritePaths=` in a drop-in). With one account per service, these folders come from `.env`
only (see [Service accounts](service-accounts.md#service-accounts)). Every value written into a unit is checked
first, before any other test, and `service install` stops with nothing installed when one
fails: a path must be absolute and made of letters, digits and `. _ @ + / -` only; any other
value (URL, host) may not contain a control character (a line break among them), `"`, `\`,
`%`, `$` or a backtick; values are inserted in one pass (a value is never read again as a
template marker). Main and the
console keep their turn journals and task resumes in `user_db/run/` (`/run` is in memory);
locks and stamps stay in `/run/elpis`. The Docker socket is hidden from main, the console,
the RAG and Qdrant (only the tool host drives Docker), and the audit key from the RAG and
Qdrant.

`./elpis start` (without systemd) applies none of this.

## `config.json` under systemd

`service install` moves `config.json` (with `config.json.bak` and `config.json.lock`) to
`/etc/elpis/config/` and leaves a link at its place: only the console writes it (Admin console),
main and the tool host read it. With one account per service, the folder and the file belong
to the console (`elpis-admin`, group `elpis-donnees`): `sudo ./elpis configure` runs the
assistant and `deploy/configure.py` under the console's account (never as root), followed by
`sudo ./elpis service install`. That run writes `config.json`, the database and the console's
own files; it never writes the operator's files: the lines `.env` would get are printed, to be
copied into `.env` from the operator's account, `mcp.json` is updated by `./elpis configure
--migrer-mcp` (without `sudo`), Caddy by `sudo deploy/caddy/install_caddy.sh`, and the platform
secrets and tokens are created by `service install`. `./elpis configure` without `sudo` stops
with that advice before any question (`--migrer-mcp` and the checks that run no core,
`--check-llm`, `--conseils-moteur`, `--verifier-mcp` and `--verifier-familles-mcp`, still run;
`--check-db` needs `sudo`). With one
account for every service, they belong to that account, and `sudo ./elpis configure` runs
`deploy/configure.py` as root: it then writes every file through its folder opened without
following any link (a random temporary file created exclusively, then renamed; owner and group
of the file it replaces, else of its folder), follows only the `config.json` link that
`service install` set, never takes a path from `config.json` (the database folder comes from
`APP_DB_PATH` or `user_db/`), opens a SQLite database only when it is a regular file of root or of
the installation's owner, and keeps the wizard's answers (those of `sudo ./install.sh` too) in a
temporary folder only root can read, never under `user_db/`. A `config.json` file put back in place of the link (an edit with
`sed -i`, for example) wins: the next `service install` moves it over the old one and restores
the link. Platform secrets found in `config.json` (`app.session_secret`, `app.encryption_key`,
`rag.service_token`) are moved to their files at each `service install`: `deploy/configure.py
--ranger-secrets`, run under the account that owns `config.json`, takes them out of it and out of
`config.json.bak` and hands them over through a pipe; root writes `.session_secret` and
`.encryption_key` next to the database, the RAG token in its file, never through a link and never
at a path taken from `config.json` (targets checked first: if one is a link, nothing is moved).
With one account per service, a missing session secret is created there (`0640 root:elpis-cle`),
so that main and the console share it.
