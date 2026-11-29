# Service accounts

`sudo ./elpis service install` runs each service under its own system account (no shell, no
password), so that a flaw in one service does not hand over the files of the others:

| Service | Account |
|---|---|
| main | `elpis-main`, primary group `elpis-donnees` |
| admin (console) | `elpis-admin`, primary group `elpis-donnees` |
| toolhost | `elpis-toolhost`, primary group `elpis-donnees`, home `/var/lib/elpis-toolhost`; the only unit that gets the `docker` group (`SupplementaryGroups=docker`) |
| rag | `elpis-rag`, primary group `elpis-rag`; cache in `/var/cache/elpis-rag` (`CacheDirectory=`); a static account, since `DynamicUser=` would impose `RestrictSUIDSGID=`, which bubblewrap does not survive |
| qdrant | a dynamic account (`DynamicUser=yes`), storage in `/var/lib/elpis-qdrant` (`StateDirectory=`: systemd keeps it in `/var/lib/private/elpis-qdrant`, where `service install` moves `rag_app/qdrant/storage` once, the folder given back to root first so that systemd hands the whole tree to the dynamic account at the next start; back to one account, the storage returns to `rag_app/qdrant/storage`, to that account) |

| Group | Members | For |
|---|---|---|
| `elpis-donnees` | `elpis-main`, `elpis-admin`, `elpis-toolhost`, the operator | shared state: database and `user_db/`, sandboxes, `logs/`, `/run/elpis` |
| `elpis-cle` | `elpis-main`, `elpis-admin` | remote backup credentials; without [keys handed by systemd](platform-keys.md#platform-keys), also the vault key, legacy encryption key and session secret: never the tool host |
| `elpis-journal` | `elpis-main`, `elpis-admin`, `elpis-toolhost` (writers), `syslog` (reader) | security journal, access log; without keys handed by systemd, also the signing key |
| `elpis-rag` | `elpis-main`, `elpis-admin`; primary group of `elpis-rag` | RAG store (main and the console write it, the RAG reads it); without keys handed by systemd, also the RAG token |

The **operator** is the account that administers Elpis: `ELPIS_USER`, otherwise the account
that ran `sudo`, otherwise the owner of the installation. It owns the code, joins
`elpis-donnees` (taken by a new session: `./elpis doctor` reads the services' files through it)
and is no longer added to the `docker` group nor to the key groups. It runs no code of the
application on the services' configuration: without their keys, the core would create new ones
next to the database. The commands that run it ask for `sudo` (`sudo ./elpis db info`,
`sudo ./elpis backup`, `sudo ./elpis vault status`, `sudo ./elpis secret ls`, `sudo ./elpis audit
verify`, `--key` included, `sudo ./elpis auth status`, `sudo ./elpis configure`); `./elpis doctor`
skips the core's checks (file locks, database, LLM server, RAG, vault, SSO), which
`sudo ./elpis doctor` runs. The checks of the tool
host bundle (`./elpis doctor`, the installer) run as the tool host does (`APP_SERVICE=toolhost`,
which never reads nor creates the session secret), and the bubblewrap probe reads no
configuration. An `elpis-*` account that already exists must be a system account without shell (uid 1
to 999, `nologin` or `false`): otherwise `service install` stops.

Root runs no code of the application. Every call `./elpis` makes under `sudo` to the core
(`exploitation.mjs`: settings, migrations, vault, backup, doctor checks), to the tool host, to the
browser service or to `deploy/configure.py` and `deploy/wizard.py` goes through one function,
`app_console`, which runs it under the console's account, from the installation folder, with an
environment built for it (the console unit's paths and groups, `.env`; never passed on a command
line) and never root's terminal (`sudo ./elpis configure` gets a new pseudo-terminal). With
systemd 250 or later, it is a transient unit (`systemd-run --wait --pipe --collect`, user
`elpis-admin`, group `elpis-donnees`) that receives the console's [platform keys](platform-keys.md#platform-keys)
from systemd and the console unit's hardening (no new privileges, no capability, system read-only
except the console's folders, `ProtectHome=` of the installed console unit, private `/tmp`, `/dev`
and IPC, no namespace, same memory and task limits; only the bubblewrap probe of `./elpis doctor`
runs without the settings bubblewrap cannot live with); its
environment goes through a file only root can read (`EnvironmentFile=`, removed afterwards), never
through the unit's properties. Older systemd: `runuser -u elpis-admin`. Root reads no path from `config.json`: the data folders it prepares come
from `.env` (or root's environment) and the installation's defaults, and the units fix them for
the services (`APP_SANDBOX_DIR`, `APP_DB_PATH`, `RAG_STORE_DIR`, `APP_MEMORY_DIR`,
`APP_SKILLS_DIR`, `APP_USER_SKILLS_DIR`, `APP_SKINS_DIR`, `MCP_SERVERS_DIR`,
`APP_FILE_HISTORY_DIR`, `APP_OFFICE_CACHE_DIR`, `CHART_CACHE_DIR`), so that a path setting of
`config.json` has no effect: `service install` and `./elpis doctor` warn about each one that
differs, with the line to put in `.env`. A mounted remote backup destination outside these
folders is reported too: open it to main and the console with a drop-in
(`sudo systemctl edit elpis-main elpis-admin`, `ReadWritePaths=`). `.env` must be absent or a
regular file of root or the operator, with one link, that no service account can write or
replace (nor its folder): otherwise these commands stop. `./elpis start` and `restart` refuse
to run under such units, as root or as the operator (`sudo systemctl start|restart
elpis.target`); `./elpis upgrade` refuses root and runs from the operator's account: the backup
and the restart ask for `sudo` by themselves, and it ends with `sudo ./elpis doctor`.

What root starts under another account never gets root's terminal: each command runs in a
session of its own (`setsid`), its input is `/dev/null` when it is a terminal, and its outputs,
to a terminal, a pipe or the installer's log alike, go through a one-pass filter
(`deploy/droits.py filtre`: OSC, DCS, APC, PM, SOS and C1 controls dropped, other escape
sequences too except colours, other control characters shown as `?`; nothing removed can
rejoin into a sequence); only a backup archive passes as it is. `sudo ./elpis configure` gets
a new pseudo-terminal (`runuser --pty`) whose screen keeps its cursor sequences but loses the
OSC, DCS, APC, PM, SOS and C1 ones. The console's commands run with umask `0007`. Under units
with one account per service, `service install` first stops every Elpis unit, so that no
running service can kill or trace the probes it runs under the services' accounts, and limits
`ptrace` to a process's own descendants (`kernel.yama.ptrace_scope = 1` in
`/etc/sysctl.d/05-elpis-ptrace.conf`, applied at once, only when the value is `0`; Ubuntu's
default, a setting of the whole host; the file sorts first, so a stricter value of another
file wins at boot); `service remove` and the return to one account remove the file (the
kernel's value comes back at the next boot) and `./elpis doctor` checks the value. The messages of `./elpis` and `deploy/droits.py` replace
control characters (line breaks included) by `?`: a file name chosen by a service adds no line
to the terminal or a log. Root takes from the core only values it can check: the unit of the
local database is `postgresql.service` or `postgresql@<version>-main.service`, anything else
stops `service install`; a unit's command must start with an absolute path. PID files are read
without following links (a regular file of digits), and root signals the process alone, never
its group; under one account per service, a service's PID file only leads to a process of that
service's account. Files the services write are read by root as regular files only, without
following links or waiting, with a size limit: `config.json` (through the one link
`service install` sets), the logs (`./elpis logs` under `sudo`, or with one account per service:
50 last lines, 1 MiB at most, filtered as above; `journalctl` keeps its own pager on a
terminal): a FIFO, `/dev/zero` or a device that acts when opened blocks or triggers nothing.

Rights are set again at every `service install`, services stopped, by `deploy/droits.py`, at
the very moment they are set (no verdict kept from earlier): each folder is opened component by
component from `/` without following any link, and refused if a service account could replace
one of its parent folders (owner, write right of its group or of everyone, unless the sticky bit
protects an entry that is not a service's), or if it is a mount point owned by a service; the
walk never crosses into another file system and never enters the `work/` folder of a sandbox
(owned by the sandboxes' user). Folders that overlap (the same, one inside the other) are
refused, except the RAG store inside the database folder. Inside each folder, only entries of
the operator and of former single accounts are taken over, plus root's folders: never a file of
root or of a service account, which a service could have moved there. The sandboxes folder, the
file history and the Office preview cache are the exception: only the tool host writes them, so
what main, the console or a former single account left there goes to the tool host too (root's
files aside). Every walk leaves the secrets, the relay authority, `run/chat_runs` and
`run/task_resume` to their own line below:

| Path | Rights |
|---|---|
| `user_db/` (and the folder of `app.db_path`, when `APP_DB_PATH` in `.env` names it too) | `2771 root:elpis-donnees`; content group `elpis-donnees`, `g+rwX`, nothing for others |
| `.vault.key`, `.encryption_key`, `.session_secret` (and their `.lock`) | `0640 root:elpis-cle`; with [keys handed by systemd](platform-keys.md#platform-keys), moved into `/etc/elpis/credentials/` (a fallback vault key kept for `vault rekey` stays here) |
| `.local_mcp_token` | `0640 root:elpis-donnees` |
| RAG token | moved from `user_db/.rag_service_token` (which `./elpis configure` may write again: it then wins at the next `service install` if it belongs to the operator, has one link and nobody else can write it; read through its descriptor, copied, then removed) to `/etc/elpis/rag.token`, `0440 root:elpis-rag` (`RAG_SERVICE_TOKEN_FILE` of main, the console and the RAG); with keys handed by systemd, to the key `rag.token`; a copy left in `user_db` (refused, or written again) is closed to its owner (`0600`), never shared |
| RAG store (`user_db/rag` by default) | `2770 elpis-main:elpis-rag`, content group `elpis-rag`, `g+rwX`; read-only in the RAG unit |
| `.db_password*` | `0640 elpis-admin:elpis-donnees` (the console rewrites it) |
| `.backup_ssh_key`, `.backup_rsync_password` | `0640 elpis-admin:elpis-cle` (main runs the scheduled remote backups) |
| `.backup_known_hosts` | `0660 elpis-admin:elpis-cle` (OpenSSH, run by main or the console, adds new hosts to it) |
| `user_db/browser-relay-ca/` | `0700 elpis-toolhost` |
| `user_db/run/` | `2770 root:elpis-donnees`, created by `service install` before the chart cache (main and the console create their folders in it) |
| `user_db/run/chat_runs/`, `user_db/run/task_resume/` | `0700 elpis-main`, content included |
| chart cache (`user_db/run/charts/`, `CHART_CACHE_DIR`) | `2750 elpis-main:elpis-donnees`, folders `2750`, files `0640`: main writes it, the tool host reads the charts of Office documents; left out of the walk of the folder that holds it |
| `user_db/run/office_locks/`, `user_db/run/navigateur/` (left by a former single account) | `0700 elpis-toolhost`, content included; under systemd the tool host keeps its locks and browser tokens in its own runtime folder (`/run/elpis-toolhost`) |
| `mcp.json`, `toolhost.json` | `0640`, operator, group `elpis-donnees` |
| `/etc/elpis/config/` (`config.json`, `.bak`, `.lock`) | folder `2750 elpis-admin:elpis-donnees`, files `0640 elpis-admin:elpis-donnees`, `config.json.bak` `0600` (console only) |
| `user_db/systems/` (console versions of the prompts), `user_db/global_skills/` (instance skill library, `learned/` drafts) | as `user_db/`; the shipped `apps/core/systems/` and `apps/core/skills/` are code, never writable by the services |
| sandboxes (`user_sandboxes/`) | `2750 elpis-toolhost:elpis-donnees`; content owner `elpis-toolhost`, group `elpis-donnees` with `g+rX` and no write, nothing for others; in each account folder (set-aside ones included), `work/` left to the sandboxes' user and `.elpis-agent/` `1707` (the tool host and the sandboxes' user, nothing for the data group) with its content untouched; `.elpis-relay/` `0755`; `_snapshots/` in a walk of its own, so that an account named `work` is walked like the others. First, an entry that is not a folder at the root of the sandboxes folder or directly under `_snapshots/`, that is neither a file nor a folder in an account's snapshots folder (`_snapshots/<account>/`), or that is in place of an account's `work/` or `.elpis-agent/`, is renamed `.ecarte-<date>-<name>` next to it, without being followed, and reported (an entry that cannot be renamed is reported and the others are still handled): check it, then delete it or move it back by hand |
| file history (`user_db/file_history/`), Office preview cache (`user_sandboxes/.office-cache/`) | `0700 elpis-toolhost`, content included; read-only for main and the console even inside `user_db/` (`ReadOnlyPaths=`) |
| memory (`user_db/memoire/`) | as `user_db/`: main writes it, the console restores it, and sets it aside, puts it back or deletes it with an account's sandbox |
| `logs/`, data folders outside the installation | `2770 root:elpis-donnees`; content `g+rwX` (outside the installation, only the content of Elpis accounts; folders accepted as below) |
| `backups/` | `0700`, operator and its primary group, content included: only `./elpis backup` writes it (with one account per service, under `sudo`; the archive is then handed to the operator); the services never reach it |
| `/etc/elpis` | `0751 root:root` (keys protected one by one) |
| `/etc/elpis/credentials/` | `0700 root:root`, each key `0600 root:root`, encrypted by `systemd-creds` ([Platform keys](platform-keys.md#platform-keys)) |
| `/etc/elpis/vault.key` | `0440 root:elpis-cle` (without keys handed by systemd) |
| `/etc/elpis/audit.key` | `0440 root:elpis-journal` (without keys handed by systemd) |
| `/var/lib/elpis/audit`, `/var/log/elpis` | `2770 root:elpis-journal`, files `0660` |
| `/run/elpis` | `2770 root:elpis-donnees` (systemd-tmpfiles) |

Folders named by the settings (`.env`; with one account for every service, `config.json` too)
are used by root, for rights and for the units' `ReadWritePaths=`, only if they are, inside the
installation, one of its state folders (`user_db`, `user_sandboxes`, `logs`, `user_skins`,
`user_skills`) or a folder below them and, elsewhere, a folder that already exists and belongs to
`root:elpis-donnees` or to an Elpis account (the default MCP folder next to the installation is
created); never `/`, the installation or one of its parents, a home folder, nor a system or Elpis
folder. A refused folder is
reported at each `service install` and left as it is: create it yourself
(`sudo install -d -o root -g elpis-donnees -m 2770 /srv/elpis-data`), then run `service install`
again. With one account for every service, a folder of that account is accepted too, and each
pass gives the state folders back to it (`0700`), content left by the Elpis accounts included;
coming back from one account per service, this is the first step, before any key is written
into them. A non-empty folder of root goes to that account only if nobody else can write its
parent (no write for group or others, or a parent of that account written by its private group).
Under units with one account per service, `sudo ./install.sh` leaves the owners and groups of the
state folders alone.

The units of main and the console get umask `0007`, the tool host `0027` (the group reads what it
writes, never writes it; the code sets the modes of what the tool host shares with the sandboxes
itself), `ELPIS_GROUPE_DONNEES=elpis-donnees` (the services then create their shared files for
the group) and `ELPIS_COMPTES` (the mode, shown by the
console and `./elpis doctor`); main and the console also get `ELPIS_GROUPE_CLE=elpis-cle`, the group
of the remote backup credentials the console writes. The tool host reads the Playwright browsers
from `PLAYWRIGHT_BROWSERS_PATH`, by default the operator's `~/.cache/ms-playwright`. When its
account cannot reach that cache (a closed home folder), `service install` copies it, if the copy is
missing or lists other browsers, to `/var/lib/elpis-toolhost/ms-playwright` (owner `elpis-toolhost`,
folders `0755`, files `0644`, programs `0755`: the sandboxes' user reads them through their mount)
and points the tool host at the copy; new browsers are copied at the next `service install`. A
`PLAYWRIGHT_BROWSERS_PATH` set in `.env` wins in the unit: that folder must then be reachable by
other accounts.

Who writes the sandboxes folder: the tool host alone. Main and the console read it (sizes,
backups) but it is outside their `ReadWritePaths=`, like the file history and the Office cache.
Main pushes an account's skills mirror through the tool host's API, on this machine as on a remote
host; the console sets aside, puts back and deletes an account's sandbox through the tool host's
internal routes; the tool host sweeps its write locks and prunes the Office cache itself. Before
it creates a sandbox, and before it starts a stopped one again, the tool host also checks that only
it (or root) can change the sandboxes folder and the account's folder, that the account's folder
is the entry of its own name (never a link to another account's), and that no link leads to
`/work`, to `.elpis-agent/` or to the Git relay; otherwise the sandbox does not start and nothing
is removed or created, users are told to ask their administrator, and the server journal asks for
`sudo ./elpis service install`. A stopped container whose `/work` is not the account's folder, or
that runs the account's commands as another user than the one now configured, is removed and
created again; nothing is removed before the account's folders, agent folder and Git relay are
checked. Containers carry that user as a label: every container created by an earlier version,
in both modes, is created again once, at its first use after this upgrade. Before a stopped
container starts again, agent locks and sockets left by another user are removed. The tool host
runs no root step (rights of `/work`, purges, stopping a process) in a container whose options are
out of date while its recreation is postponed (for example while the image is missing). A
set-aside sandbox is emptied through a container of its own,
whose `/work` is checked again just before it is emptied. The tool host also uses its browser
relay authority, the file history, the Office cache, its Office locks and each account's snapshots
folder and files only when they belong to it and are not links; otherwise the feature is refused
at once and the server journal says why. While the services are stopped, `service install` stops
this instance's running sandbox containers (those whose `/work` is under the sandboxes folder):
each one starts again at first use once its mounts are checked again, with what was installed in
it; the processes that were running in it stop. A container that cannot be stopped is reported,
and the step is reported as failed.

An account whose skills folder was left in its sandbox by an older version (`<sandboxes>/<account>/skills`
with no protected store yet) has it taken into `user_skills/<account>` by `service install`, by
renaming, without following links; the tool host then replaces the sandbox copy with the mirror of
that store. A link, a file, or a folder that a service can change is left as it is, with a notice:
the folder may not be an account; if it is one, take its skills over by hand.

Each account's memory lives in `user_db/memoire/<account>/` (`APP_MEMORY_DIR` in `.env` to move
it; with one account per service, a memory folder inside the sandboxes folder is refused).
`service install`, and `./elpis start` with one account, move an older `<sandboxes>/<account>/memory`
(and an `.memory` left by older versions, when there is no `memory`) there before the services
start, by renaming, without following links; with one account, under that account; with one
account per service, what the operator, a former single account or a service left in the moved
folder is then given to `elpis-main` (group `elpis-donnees`, `g+rwX`, nothing for others);
anything else (root's included) is left as it is and reported. An empty destination is replaced; a link or a file
is left with a notice; a destination that is not empty or another file system is reported and
left as it is: move it by hand. Under systemd with one account, `./elpis upgrade` moves it too,
between stopping and starting the units, when run by the units' account or root; with one account
per service, it moves at the next `sudo ./elpis service install`: run it after upgrading (units
installed before keep their memory folder until then). With one account, an account that has no
memory folder yet and whose memory is still at a former place, and is its own, has it copied
(folders and regular files of 16 MiB at most, dates kept, no link followed) the first time it is
read; with one account per service, only `service install` moves it.

## An installation other accounts can reach

The service accounts read the code: every folder from `/` down to the installation must let
other accounts through (`o+x`), and the code must be readable by them (Playwright browsers out
of their reach are copied, above). A clone in a home folder is not (`/home/<name>`
is 0700 on Debian, 0750 on Ubuntu). On a first installation, `./install.sh` asks for the mode
before installing anything: in a standard installation (or with `--standard`), it moves such a
clone to `/opt/elpis`. `ELPIS_DOSSIER_INSTALL` names another folder: an absolute path outside
the clone, which must not exist or be an empty folder, below folders (links followed) the
service accounts can pass through and not every account can write to (unless sticky, like
`/tmp`); otherwise it stops before moving anything. It then removes the `venv/` left by an
interrupted run and goes on from the new place with the same options (relative paths given to
`--offline`, `--caddy-cert` and `--caddy-key` still point to the same files) and the same log.
`--service` never moves the clone: it stops with the reason; code the service accounts cannot
read stops both, with the `chmod` that opens it (`ELPIS_COMPTE_UNIQUE=1`: one account, no
stop). Run by hand, `service install` keeps one account for every service, as
before (fallback mode, `ELPIS_COMPTES=repli`), says why, and `./elpis doctor` warns at every
run; `./install.sh` then ends with a warning. This fallback only happens on a first installation:
once units with one account per service are installed, or the `elpis-main` account exists, a
closed folder or a failed probe
stops `service install` with the reason and leaves the units as they were (a service must not
be able to force the fallback); one account is then chosen only explicitly
(`sudo ELPIS_COMPTE_UNIQUE=1 ./elpis service install`). Without questions, wherever the clone is:

```bash
git clone https://github.com/toto-fou/Elpis.git elpis && cd elpis
./install.sh --standard      # or ./install.sh, then « Standard installation »; the clone ends in /opt/elpis
cd /opt/elpis
```

For an existing installation, either let other accounts through its parent folders
(`chmod o+x /home/alice`: they can then reach paths they know, not list the folder; the files
keep their own rights), or move it: stop the services (`sudo systemctl stop elpis.target`),
move the folder, remove `venv/` (its scripts carry the old path), check the absolute paths of
`config.json` (`sandbox_dir`, `app.db_path`…), then run `./install.sh --yes --service` from the
new place. Then run `sudo ./elpis service install` again: each pass converges to the mode
in force, with no other command.

To keep one account on purpose: `sudo ELPIS_COMPTE_UNIQUE=1 ./elpis service install`
(`ELPIS_COMPTES=unique`; `ELPIS_USER` then names that account, `./elpis doctor` only reports
it). `service remove` keeps the accounts and groups.
