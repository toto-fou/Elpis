# System prerequisites (apt packages)

`install.sh` installs by itself, with `apt-get`, the OS packages listed in
[`deploy/prerequis-apt.txt`](../../deploy/prerequis-apt.txt) that are missing
(`dpkg-query`): the base right after sudo, before the wizard (which runs in
Python), then, after the summary that lists them, the group for each chosen
component. `apt-get update` runs once before the first installation, and
waits up to 5 min for the package lists to be unlocked;
`apt-get install -y --no-install-recommends` runs without prompts
(`DEBIAN_FRONTEND=noninteractive`) and waits up to 5 min for the dpkg lock
(automatic updates on a first boot). A line `a | b` in the file accepts either
and installs the first one the repositories offer: Docker CE instead of
`docker.io`, Docker client in `docker.io` on Debian 12 and Ubuntu 24.04,
libraries without the `t64` suffix on Debian 12. With a sandbox (not with
`--sandbox none`), the `docker` service is enabled and the application account
joins the `docker` group: the installation builds the image under sudo,
`--start` goes through `sg docker`, and the systemd services get the group
automatically; for your own `docker` commands, sign in again.

Without administrator rights, with `--no-apt` (check only), or if apt fails,
`install.sh` stops: it lists the missing packages, prints the apt command to
run and the option that removes the component concerned. `--skip-system`
neither checks nor installs anything. `./elpis doctor` repeats the check.
Offline, apt goes through the LAN mirror or the OS installation media (DVD,
mounted ISO image). Node.js is not listed: it ships with Elpis. The commands,
for a manual installation (`--no-apt`), with Debian 13 names:

```bash
# socle: Python and its venv, downloads, certificates, git updates, bubblewrap jail
sudo apt install --no-install-recommends python3 python3-venv git curl \
    ca-certificates openssl bubblewrap
# sandbox: Docker for the users' sandbox (terminal, code execution)
sudo apt install --no-install-recommends docker.io docker-cli xz-utils
# apercus-office: LibreOffice in a bubblewrap jail (Word, Excel, PowerPoint previews)
sudo apt install --no-install-recommends \
    libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui \
    fonts-dejavu fonts-liberation fonts-crosextra-carlito \
    fonts-crosextra-caladea
# https: Caddy front end (local certificate or Let's Encrypt)
sudo apt install --no-install-recommends caddy
# postgresql-local: PostgreSQL server on this machine (--db postgres-local)
sudo apt install --no-install-recommends postgresql
# sauvegarde-distante: send backups with scp or rsync over SSH
sudo apt install --no-install-recommends openssh-client rsync
# construction-hote: compile node-pty when the tool host is built from source (no offline package)
sudo apt install --no-install-recommends build-essential python3
```

On Debian 12 and Ubuntu 24.04, `install.sh` picks the form the repositories
offer by itself (without `docker-cli`, which `docker.io` provides; on
Debian 12, without the `t64` suffix); Caddy comes from main on Debian 12 and
13, from universe on Ubuntu 24.04. Elsewhere, `install.sh` and `./elpis doctor`
handle only the base: install the equivalent of the file, then run
`./install.sh --skip-system`.

The browser needs no apt package on the host: the Chromium headless shell only
runs inside the sandboxes, whose image carries its libraries and fonts. An
installation made before keeps the packages of the former `navigateur` group:
nothing is removed.

`./install.sh --dry-run` prints what the installation would do on this
machine, without prompts (default answers and command-line options), without
calling or asking for sudo and without writing anything (no apt, `node/`,
`venv/`, configuration, database or temporary file). In order: missing apt
packages and the `apt-get` command (names read by `apt-cache`), `docker`
service and group, venv, Node.js, bundles, bubblewrap, database, browser,
Qdrant, sandbox image, configuration, startup; on an existing installation,
what is kept as is (`config.json`, `.env`, `user_db/`, `user_sandboxes/`);
with `--offline`, the package's parts. It also says why sudo would be
requested: indispensable (apt packages, Caddy, local PostgreSQL, systemd
services) or not (`docker` service and group). It exits 0 if the installation
could run to the end, otherwise 1 with the reason: missing packages with
`--no-apt` or without rights, sudo indispensable for an account outside the
`sudo`, `admin` and `wheel` groups (sudoers not read: this is an estimate),
incomplete offline package, unsupported system.
