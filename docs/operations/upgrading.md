# Upgrading

```bash
./elpis upgrade                      # full backup, then upgrade
./elpis upgrade --yes                # same, without a question
./elpis upgrade --no-backup          # without a prior backup
./elpis upgrade --offline <package>  # without network, from the offline package
```

## Upgrading to 0.5.0

From 0.3.0 or any later version, in the Elpis folder, under the account that owns it
(`sudo` is asked for when needed).

With network access, get the code first, this once: `./elpis upgrade` alone still runs
the script of the version in place, which does not install the fonts and, from 0.3.0,
can stop at the sandbox image. If it was already run, these lines finish the work.

```bash
git rev-parse --short HEAD              # commit in place, to note for a rollback
git pull --ff-only && ./elpis upgrade
```

Without network access, with the [offline package](offline-install.md) of 0.5.0:

```bash
bash <package>/upgrade.sh --dir /opt/elpis --check   # checks only, nothing changes
bash <package>/upgrade.sh --dir /opt/elpis
```

Both scripts also run as root, the code staying its owner's: with `sudo`, for one
password at the start, or from `su -` on a server without it. `git pull` stays under the
account that owns the folder.

What changes on the server:

- the fonts of the Office previews and PDFs are installed;
- the sandbox image becomes 1.8.1: each sandbox is recreated at its next use, and what
  had been installed in it outside `/work` is lost;
- older systemd units (one account for every service, or data still in the code folder)
  are written again by `sudo ./elpis service install`: one account per service, data in
  `/var/lib/elpis`. In a folder closed to the other accounts, they stay as they are and
  `./elpis doctor` says what to do first;
- `.odt`, `.ods` and `.odp` files can no longer be exported to PDF;
- LibreOffice and bubblewrap no longer serve. Remove them by hand if nothing else uses
  them: `sudo apt remove 'libreoffice-*' bubblewrap`, and `/etc/apparmor.d/elpis-bwrap`
  on Ubuntu.

## What the upgrade does

It stops at the first step that fails: fix the cause and run it again, with
`--no-backup` if the backup was already made.

1. Refusal if the repository has local modifications.
2. Full backup in `backups/`, which fails if the database could not enter it.
3. `git pull --ff-only`. The script of the new version takes over, and prints the start
   and end commits (`Code : a1b2c3d → e4f5a6b`, note the first for a rollback).
4. Steps that need root, listed and done after one question (none with `--yes`): the
   missing apt packages (`deploy/apt-prerequisites.txt`) and, at the restart, the systemd
   units that still run every service under one account or keep the data in the code
   folder. After a refusal, or without a terminal, the upgrade goes on and shows the
   commands to run.
5. Python dependencies, Node.js runtime of `deploy/node/node.env` in `node/`, then core,
   tool host and interface (`npm ci`, `npm run build`, with the official archive's npm
   for the duration of the build). The old core and tool host stay in place if their
   build fails. The browser service's modules and its Chromium shell are reinstalled
   when they changed.
6. Sandbox image expected by the code, loaded from
   `deploy/docker/sandbox/elpis-sandbox-<version>.tar.gz` if the archive is there,
   otherwise built. An account outside the `docker` group, such as the operator of one
   account per service, does it through sudo, never joins the group, and gets the build
   files back.
7. Restart. It applies the database migrations, **forward only**; `./elpis restart` and
   `./elpis doctor` show beforehand those that wait.
8. Checks: the application and the console answer, no migration is pending, then
   `./elpis doctor`.

These steps need the network (pip, npm, nodejs.org). With `--offline`, the package takes
its place: `upgrade.sh` checks everything before changing anything (sums of the package,
versions, architecture, Python, local modifications), has the version in place make the
backup and puts the new code there, from the git history of the package; the script of
the new version then does steps 4 to 8 from the package. A folder without git gets the
code from an archive: the files it replaces are kept in `code-<version>-<date>.tar.gz`,
and those the new version deleted stay in place without bothering the core, whose check
covers only the sources listed in `apps/core/dist/construction.json`.

**Re-running `install.sh` on an existing installation** also upgrades it, and is the
only way from the Python core to the TypeScript core. With `--yes`, nothing is asked (except sudo, at the start) and the
configuration is not redone: `config.json`, `.env` and the database
(`user_db/`) stay as they are, and the database receives its migrations at
startup. The script installs the missing apt packages, updates the venv, puts
Node.js in `node/`, builds the core, the tool host and the interface
(`deploy/node/installer.sh node`, `bundles` then `web`), loads or builds the
expected sandbox image, updates `mcp.json` (relays, tool families) and, with
`--service`, rewrites the systemd units then starts (`--start` without
systemd). Components stay as in the installation: the browser stays installed
or not, the sandbox too (kept if there is an `elpis/sandbox` image or an
`elpis-sb-*` container, or if Docker does not answer; `--sandbox build` or
`--sandbox none` to decide), Caddy keeps its configuration (`--with-caddy`
redoes it). Without `--yes`, `./install.sh`
reopens the wizard, pre-filled with the current configuration, and reapplies it
(`./elpis configure`). `./install.sh --dry-run` shows beforehand what would be
done and what would be kept, without writing anything.

**Moving from the Python core (0.0.1, tag `python-final`) to the TypeScript core (0.1.0).** Do not use
`./elpis upgrade`: it is still the 0.0.1 script that runs, and it restarts the Python core that 0.1.0 removed
(`server/gunicorn_conf.py`, `toolhost/`). It then exits with an error after about 90 s ("L'application ne
répond pas après la mise à jour", "The application does not answer after the update": the message the script
prints), without a migration check or `doctor`, service stopped; under systemd, the old units fail and restart
in a loop (every 3 s). Under the application account, at the repository root:

```bash
git rev-parse --short HEAD           # start commit, to note for a rollback
./elpis backup full                  # full backup, using the 0.0.1 script
sudo systemctl stop elpis.target     # without systemd: ./elpis stop
git pull --ff-only
./install.sh --yes --service         # without systemd: --start instead of --service
./elpis doctor
```

`sudo` is requested at the start of `install.sh` (apt packages, `docker`
group, systemd units). Without sudo rights, replace `--service` with `--start`:
if sudo is refused, `install.sh` continues without the system steps provided
the apt packages are already there (`./install.sh --dry-run --start` tells you
beforehand). With a sandbox, the `elpis/sandbox:1.7.0` image is already there
if 0.0.1 built it, otherwise `install.sh` builds it (10 to 20 min); without a
sandbox, it installs neither Docker nor an image. Already ran
`./elpis upgrade`? Its error is expected and the code is already pulled: stop
the services (`sudo systemctl stop elpis.target`; without systemd,
`./elpis stop`), then `./install.sh --yes --service`. Offline: services stopped,
code replaced (above), then `./install.sh --yes --offline <package> --service`.
Users sign in again: the session format changes.

Two settings change meaning when moving to 0.1.0:

- **Cloud providers for accounts**: without `llm.allowed_provider_types`,
  non-administrator accounts can no longer connect a cloud provider, and their
  personal cloud connectors stop serving. To keep them, check the wanted types
  in Admin console › Users & access › Default permissions › Allowed providers (details:
  docs/configuration/llm-engine.md). Shared connectors and
  administrators' connectors do not change.
- **Rollbacks to Python**: `ELPIS_TOOLHOST=python`, `ELPIS_APPMCP=python` and
  `ELPIS_CLI=python` no longer have any effect; `./elpis doctor` reports those
  that remain in `.env`, to be removed. The complete return to the Python
  version goes through the `python-final` tag (below).

**Upgrading from 0.2.0 (new folder layout).** The interface is built into
`apps/frontend/dist/`, the shipped prompts and skills are `apps/core/systems/`
and `apps/core/skills/` (read-only: the services no longer write there), the
browser service, the Office engine and the sandbox agent are in `services/`.
What the application writes is under `user_db/`: the instance skill library in
`user_db/global_skills/` (with the `learned/` drafts) and the prompts edited in
the console in `user_db/systems/`; both are in the backups. After `./elpis
upgrade`:

- Run `./elpis doctor` again: the one that ends the first upgrade still runs
  from the previous script and can report the old paths.
- Run `sudo ./elpis service install`: it moves the administrators' skills and
  the `learned/` drafts of the old `skills/` folder into `user_db/global_skills/`
  and copies the prompts edited in an earlier version (a changed file of
  `apps/core/systems/`, or a file left in `system_prompts/`) into
  `user_db/systems/`. Nothing is overwritten; what is left is reported.
- The old folders `frontend/`, `skills/`, `system_prompts/`, `browser-service/`,
  `office/` and `sandbox-agent/` now only hold files git does not track
  (build output, `node_modules/`, `__pycache__/`, drafts, saved browser states
  with session cookies) and are no longer read: delete them by hand.
- The shipped skills were renamed (`appearance`, `create-a-skill`,
  `create-a-routine`, `create-an-agent`); the old names are not read any more.
  Check the skills attached to routines and the skills saved under an old name.
- The optional AGPL extras (PyMuPDF, pdf2docx in the `venv/`) are gone;
  `./elpis upgrade` no longer updates them, and an administrator may remove
  them with `venv/bin/pip uninstall PyMuPDF pdf2docx`.

**MariaDB/MySQL is no longer supported** (SQLite and PostgreSQL remain). An
instance still on this engine moves off it **before** the upgrade, with the
version in place: Admin console › System › Data › "Go back to SQLite" (full, verified
copy; the old SQLite file is kept as `app.db.bak-<date>`), or "Migrate and
switch" to an empty PostgreSQL; on the command line, `./elpis db transfer --to
postgres://…` then `./elpis db use postgres://…`. `install.sh` and
`./elpis configure` refuse to continue as long as the database is set to
MariaDB/MySQL. If the upgrade is already done: the application refuses to
start, with a message in the log, without writing to any database; go back to
the previous code (`git update-index -q --refresh`, `git reset --keep <start
commit>` then `venv/bin/pip install -r requirements.txt`, without
restoring the database), move off MariaDB as above, then upgrade again. The
MariaDB server, installed from the OS packages, is uninstalled by hand if it
is no longer used.

The tool host (`toolhost`) is required: the application no longer starts a
tools subprocess in its place. Account-bound tools are served by main:
`./elpis configure`, `./elpis start` and `./elpis upgrade` remove from
`mcp.json` the `http://127.0.0.1:8766/...` URLs of `role: app` entries (a
remote URL set by hand is kept; `./elpis doctor` reports those that remain),
and `sudo ./elpis service install` removes an `elpis-appmcp` unit left in
place. `./elpis configure` also sets `relay: true` in an existing `mcp.json`;
as long as it is missing, main keeps serving the sandbox and the terminal
itself.

For an installation that predates the security changes of the current
version:

- LibreOffice no longer draws the Office previews and PDFs
  ([above](#upgrading-to-050)). Its settings in `config.json › office_preview`
  (`isolation`, `soffice_bin`, `timeout_s`, `wait_s`, `slots`, `slots_per_user`,
  `max_pdf_mb`, `first_pages`, `full_timeout_s`, `max_pages`, `xlsx_max_pages`) no
  longer have any effect, and the `profiles` and `jobs` folders of the preview cache
  (`user_sandboxes/.office-cache`) can be removed by hand.
- The tools' and editor's Git runs in the sandbox; its network operations go
  through the host relay, over `https` or `http` only (no more `ssh` or
  `git://`).
- The sandbox image becomes `elpis/sandbox:1.8.1`, **mandatory**:
  `./elpis upgrade` loads or builds it; otherwise `./install.sh --sandbox
  build`, or `deploy/docker/sandbox/load_image.sh <archive>` offline. As long
  as it is missing, existing containers are not recreated and, without the new
  image's agent, the sandboxes' files, editor and Git are unavailable (explicit
  message); only the terminal and command execution still work. They are
  recreated on first use once the image is present. The image no longer has
  LibreOffice (`soffice`).
- The containers keep only the capabilities they need: without `NET_RAW`, `ping` works,
  `tcpdump` and `mtr` do not. A specific need is restored in Admin console › Sandbox ›
  Limits & policy › Advanced ("`docker run` flags", one argument per line, for
  example `--cap-add=NET_RAW`); it applies to containers created afterwards
  (delete them in "Active containers", they are recreated on next use). A
  third-party image derived from an `elpis/sandbox` older than 1.7.0 must
  remove the file capability from `ping` (`setcap -r /usr/bin/ping`) or start
  again from 1.7.0.
- Without a `security.listen` setting (configuration from before this
  setting), the application stays open to the network, as before;
  `./elpis configure --listen local` restricts it to this machine.
- The browser only runs in the sandboxes now. What the former central browser
  service left (its data in `user_db/browser/` or in folders of
  `browser-service/` such as `cookies/`, the token
  `user_db/.browser_service_token`, the packages of the former `navigateur` apt
  group) is no longer used and stays in place: delete it by hand if you wish
  (saved states keep session cookies). Run `sudo ./elpis service install` once
  after the upgrade: it removes the old `elpis-browser` unit, which would
  otherwise keep restarting (the service no longer starts outside a sandbox).
