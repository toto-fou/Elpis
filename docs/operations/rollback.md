# Rolling back

Migrations go forward only, so a rollback = the old version of the code **and**
the database from before the upgrade.

```bash
sudo systemctl stop elpis.target
data="$(./elpis data-dir)"
git update-index -q --refresh      # install.sh touched tracked files
git reset --keep a1b2c3d           # start commit printed by upgrade
venv/bin/pip install -r requirements.txt
# SQLite database: the backup snapshot is a standalone file.
unzip -p "$data"/backups/backup_complet_<horodatage>.zip db/app.db > "$data"/user_db/app.db
sudo systemctl start elpis.target
```

Since the version where the sandbox agent alone writes to `/work`, the files
in `/work` belong to the container user, with no write access for others: the
old version, which wrote from the host, redoes its own permission repair at
first startup (the new version's markers are removed for this). Restart the
sandbox containers after the rollback (Admin console › Sandbox › Containers › Active
containers).

The rest of the archive (sandboxes, `user_db/`, skills…) is restored from
Admin console › System › Data › Restore, within the limit of 500 MB per upload
(`APP_MAX_RESTORE_MB`), or unpacked by hand with services stopped. Database on
a PostgreSQL server: restore it with the server's tools, or start again from
the backup's SQLite snapshot (see [Recovering from an
incident](incident.md#recovering-from-an-incident)).

## Returning to the Python version (tag `python-final`)

The `python-final` tag designates the last Elpis version with a Python core.
0.1.0 leaves the database readable by it: the TypeScript core runs no
destructive migration on it. The return is therefore done through the code,
without restoring the database. The units are first removed by the current
`./elpis`: the elpis-tools one, set by the first 0.1.0 releases, does not exist
in the Python version and would restart endlessly.

Under the application account, at the repository root:

```bash
sudo ./elpis service remove          # core and tool host units (and the removed elpis-tools one)
git fetch origin tag python-final    # the tag, if not already there (network)
git update-index -q --refresh        # install.sh touched tracked files
git reset --keep python-final
venv/bin/pip install -r requirements.txt
sudo ./elpis service install         # Python version units, started
./elpis doctor
```

Without systemd: `./elpis stop` instead of `service remove`, the `git` and
`pip` commands, then `./elpis start`.

Without network: dependencies come from the Python version's offline package,
prepared beforehand on a connected machine
(`git checkout python-final && ./make_release.sh`):
`venv/bin/pip install --no-index --find-links <package>/wheels -r requirements.txt`.
Server installed from an archive (no `.git`): services stopped
(`sudo ./elpis service remove`), replace the code files with those of the tag's
archive (`git archive --format=tar.gz -o elpis-python-final.tar.gz
python-final`, on the connected machine), as for an offline upgrade, then run
`./install.sh --offline <python-final package>` and
`sudo ./elpis service install`.

`node/`, `apps/core/dist`, `apps/toolhost/dist` and `apps/frontend/dist` stay on
disk, with no effect on the Python version's `./elpis`. The `dist` folders are
ignored by git; `node/` is not in `python-final`: `git status` shows it
untracked (`?? node/`), with no consequence (`./elpis upgrade` looks only at
tracked files). Keep it to return to 0.1.0, or delete it. The database keeps
0.1.0's `shell_jobs` and `shell_job_events` tables (and their `kind` and
`detail_json` columns for background subagents, ignored by an older core: a
background subagent left active after a hard stop would pass there for a
command, which the tool host declares lost), and `mcp.json` its migration
(`relay: true`, `elpis-office` family): the Python version copes with it.
Non-administrator accounts' personal cloud connectors become usable again there
(it allows all types). Users sign in again: the session cookies of the two
versions differ. If the database has already received migrations added by the
TypeScript core, start again from the backup taken before the upgrade
([Rolling back](#rolling-back)).

To return to the TypeScript version afterwards: services stopped,
`git update-index -q --refresh`, `git reset --keep <TypeScript commit>`
(found with `git reflog`), then `./install.sh --yes --service` (`--start`
without systemd; without network, `--offline <package>`). It keeps Node.js and
the core and tool host bundles if they match the sources, and rebuilds the
interface; by hand, this is `deploy/node/installer.sh node`, then `bundles`,
then `web`, and `sudo ./elpis service install`.

## Operations commands run by the core

`./elpis backup`, `./elpis db`, the backup step of `./elpis upgrade` and the
checks of `./elpis doctor` (database reachable, file locks, bubblewrap, LLM
server) go through the Node.js core (`apps/core/dist/exploitation.mjs`): same
options, same outputs and same exit codes as in the Python version. The venv is
now used only for the Office engine and `./elpis configure`.
`./elpis configure` itself asks the core to test a database (`db check`), to create
the database and the administrator account (`admin`) and to save the cloud
connector (`connecteur`, API key encrypted by the core); `admin` and `connecteur` read
a JSON request on stdin, so no secret goes on a command line. The configuration
therefore needs the core bundle, which `./install.sh` builds before configuring.
