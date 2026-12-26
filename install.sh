#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# =============================================================================
#  install.sh — installs and configures Elpis, in one command
# =============================================================================
#
#  Target: Debian 12/13 or Ubuntu 24.04. Run it from the account that will run
#  the application (sudo is requested at the start, once), or with
#  "sudo ./install.sh": the system steps then run as root and the application
#  under the account that ran sudo, never as root.
#  Idempotent: rerunning the script only redoes what is missing.
#
#  Without options, a page-by-page WIZARD asks every question first
#  (components, database, LLM, access, voice, administrator), shows a
#  summary, then installs and configures without further questions. An
#  answer turns off the inputs it makes useless (no Caddy, no HTTPS; local
#  database, nothing to enter; no administrator rights, nothing that asks
#  for them). Keyboard: ↑↓ Space Enter, Tab to change page.
#  First installation: the mode comes first, wherever the repository is.
#  Standard: Elpis starts with the machine (systemd services, one account per
#  service), repository moved to /opt/elpis if those accounts cannot reach it;
#  trial: ./elpis start in this folder, on demand.
#
#  Steps:
#    1. system prerequisites: the apt packages of deploy/apt-prerequisites.txt,
#       installed by apt-get: the base (Python, git, curl...) right after
#       sudo, before the wizard; the groups of the chosen components after
#       the summary. Without administrator rights, with --no-apt or if apt
#       fails: list, apt command to run, then stop
#    2. Python environment (venv/): requirements*.txt
#    2a. core: Node.js 24 in node/ (the official archive without npm,
#       npx or corepack; checksums and fingerprint pinned in deploy/node/node.env)
#       and bundle apps/core/dist (offline package, else npm ci + npm run
#       build with the npm of the archive, kept for the duration of the build)
#    2b. tool host: bundle apps/toolhost/dist (same source; from
#       the sources, npm ci compiles node-pty: build-essential and python3)
#    3. database: prepared (local server) and TESTED before the next steps
#    4. browser service: npm ci, bundle services/browser/dist (offline
#       package, else built here) + Chromium headless shell and ffmpeg
#       (Playwright), mounted in the sandbox of each account (the only place
#       where the browser runs)
#    5. Docker sandbox image: docker build (or --pull / --offline)
#    6. optional: Caddy configuration (HTTPS; its package comes from
#       step 1)
#    7. configuration (wizard answers), then service or start
#
#  Usage:
#    ./install.sh                     wizard (interactive terminal)
#    ./install.sh --plain             questions on plain lines, no wizard
#    ./install.sh --yes               no questions: default answers
#                                     (+ options below), configure --yes,
#                                     no start unless --start/--service/--standard
#    ./install.sh --dry-run           prints in order what would be done
#                                     (apt packages included), no questions, no
#                                     sudo and nothing written; exit code 0 if
#                                     the installation could run to the end
#
#  Components (prefill the wizard, or answer without it):
#    --with-caddy  | --no-caddy       Caddy HTTPS front end
#    --caddy-cert FILE --caddy-key FILE
#                                     certificate from your PKI (fullchain) for the
#                                     Caddy front end, instead of the local CA (rerun = renew)
#    --data-dir FOLDER                data folder (database, sandboxes, backups),
#                                     outside the code; at the first
#                                     installation; as services: /var/lib/elpis
#                                     by default
#    --with-agpl   | --no-agpl        accepted and ignored (old scripts)
#    --with-browser | --no-browser    browser service (Chromium, in the sandbox)
#    --db sqlite|postgres-local|external
#                                     database: SQLite file (default),
#                                     PostgreSQL prepared ON THIS MACHINE
#                                     (postgresql package installed by apt), or
#                                     an existing PostgreSQL server
#    --sandbox build|pull|none        sandbox image: built (default),
#                                     pulled from a registry, or none
#    --pull [IMAGE]                   = --sandbox pull (ELPIS_SANDBOX_PULL_REF)
#    --no-sandbox                     = --sandbox none
#    --offline DIR                    no network, from the package produced by
#                                     make_release.sh
#    --no-apt                         apt packages checked but not installed:
#                                     if any is missing, apt command then stop
#    --skip-system                    apt packages neither checked nor installed
#                                     (other system: deploy/apt-prerequisites.txt)
#
#  After the installation:
#    --configure | --no-configure     configure (default: yes)
#    --standard                       standard installation: systemd services, one account
#                                     per service, repository moved to /opt/elpis if needed
#    --service                        install the systemd services
#    --start                          start right away (./elpis start)
#    --no-start                       neither of the two
#    The options of configure go after "--":
#      ./install.sh --yes --service -- --llm-url http://gpu:8080 --admin-user admin
#      ./install.sh --yes --db external -- --db postgres --db-host db.lan
#      ./install.sh --yes -- --listen lan   (HTTP open to the network; default:
#                                          127.0.0.1, this server only)
#      ./install.sh --yes -- --engine vllm --llm-url http://gpu:8000
#                                         (llamacpp, vllm, sglang or generic)
#      (secrets through the environment: ELPIS_CFG_ADMIN_PASSWORD,
#       ELPIS_CFG_DB_PASSWORD, ELPIS_CFG_LLM_API_KEY)
#
#  Full log: as root, /var/log/elpis-install.log; otherwise
#  logs/install.log if the data is in the code, or .install.log at the
#  root (new instance, one account per service, data elsewhere)
#  (the wizard screens do not go there, nor do passwords).
# =============================================================================
set -uo pipefail
# "su" without "-" keeps the user's PATH, without /usr/sbin or /sbin:
# runuser, usermod... would not be found as root.
for d in /usr/local/sbin /usr/sbin /sbin; do
    case ":$PATH:" in *":$d:"*) ;; *) PATH="$PATH:$d" ;; esac
done
export PATH

ROOT="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
CALL_DIR="$(pwd -P)"
# Rerun of the standard installation: call folder of the first pass (relative paths of the options), followed into the moved repository.
[ -z "${ELPIS_INSTALL_RELANCE+x}" ] || CALL_DIR="${ELPIS_APPEL_HERITE:-$PWD}"
cd "$ROOT"
VENV="$ROOT/venv"
PYBIN="${PYTHON_BIN:-python3}"

# shellcheck source=deploy/node/node.env
. "$ROOT/deploy/node/node.env"
# shellcheck source=deploy/apt-prerequisites.sh
. "$ROOT/deploy/apt-prerequisites.sh"

# ── Options ──────────────────────────────────────────────────────────────────
# Empty = not decided yet (question asked in interactive mode).
WITH_CADDY=""; WITH_BROWSER=""; CADDY_CERT=""; CADDY_KEY=""
SANDBOX_MODE=""; DB_MODE=""; DO_SYSTEM=1; DO_APT=1; OFFLINE_DIR=""; PULL_REF="${ELPIS_SANDBOX_PULL_REF:-}"
ASSUME_YES=0; DRY_RUN=0; DO_CONFIGURE=""; AFTER=""; PLAIN=0   # AFTER: service | start | none
DATA_DIR="$ROOT"; NEW_DATA_DIR=""; CONFIGURE_ARGS=(); INSTALL_ARGS=("$@"); INSTALL_MODE=""; MOVED=0; NON_STANDARD=0   # INSTALL_MODE: standard | trial; MOVED: rerun after the move
while [ $# -gt 0 ]; do
    case "$1" in
        --with-office|--no-office) echo "$1: no effect, Office previews no longer need LibreOffice." >&2 ;;  # accepted until 0.6.0
        --with-caddy)   WITH_CADDY=1 ;;   --no-caddy)   WITH_CADDY=0 ;;
        --caddy-cert|--caddy-key)
                        [ $# -ge 2 ] && [ -n "$2" ] || { echo "$1 expects a file." >&2; exit 2; }
                        case "$2" in /*) _f="$2" ;; *) _f="$CALL_DIR/$2" ;; esac
                        _f="$(realpath -m -- "$_f")"
                        [ -e "$_f" ] || { echo "$1: $_f not found." >&2; exit 2; }
                        if [ "$1" = "--caddy-cert" ]; then CADDY_CERT="$_f"; else CADDY_KEY="$_f"; fi
                        shift ;;
        --data-dir)     NEW_DATA_DIR="${2:?--data-dir expects a folder}"; shift ;;
        --data-dir=*)   NEW_DATA_DIR="${1#*=}"; [ -n "$NEW_DATA_DIR" ] || { echo "--data-dir expects a folder" >&2; exit 2; } ;;
        --with-agpl|--no-agpl)
                        echo "$1 ignored: the AGPL extras (PyMuPDF, pdf2docx) are no longer installed." >&2 ;;
        --with-voice|--no-voice)
                        echo "$1 ignored: the voice engine is installed on a dedicated machine (deploy/voice/README.md)." >&2 ;;
        --with-browser) WITH_BROWSER=1 ;; --no-browser) WITH_BROWSER=0 ;;
        --no-sandbox)   SANDBOX_MODE=none ;;
        --db)           DB_MODE="${2:?--db expects sqlite, postgres-local or external}"; shift ;;
        --db=*)         DB_MODE="${1#*=}" ;;
        --sandbox)      SANDBOX_MODE="${2:?--sandbox expects build, pull or none}"; shift ;;
        --sandbox=*)    SANDBOX_MODE="${1#*=}" ;;
        --pull)         SANDBOX_MODE=pull
                        if [ $# -gt 1 ] && [ "${2#-}" = "$2" ]; then PULL_REF="$2"; shift; fi ;;
        --pull=*)       SANDBOX_MODE=pull; PULL_REF="${1#*=}" ;;
        --skip-system)  DO_SYSTEM=0 ;;
        --no-apt)       DO_APT=0 ;;
        --offline)      OFFLINE_DIR="${2:?--offline expects a folder}"; shift ;;
        --offline=*)    OFFLINE_DIR="${1#*=}" ;;
        -y|--yes)       ASSUME_YES=1 ;;
        --plain)        PLAIN=1 ;;
        --dry-run)      DRY_RUN=1 ;;
        --configure)    DO_CONFIGURE=1 ;; --no-configure) DO_CONFIGURE=0 ;;
        --standard)     AFTER=service; INSTALL_MODE=standard ;;
        --service)      AFTER=service ;;
        --start)        AFTER=start; NON_STANDARD=1 ;;
        --no-start)     AFTER=none; NON_STANDARD=1 ;;
        --)             shift; CONFIGURE_ARGS=("$@"); break ;;
        -h|--help)      sed -n '3,/^#  Full log/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
    esac
    shift
done
CADDY_ARGS=()
if [ -n "$CADDY_CERT$CADDY_KEY" ]; then
    [ -n "$CADDY_CERT" ] && [ -n "$CADDY_KEY" ] || { echo "--caddy-cert and --caddy-key go together." >&2; exit 2; }
    [ "$WITH_CADDY" != 0 ] || { echo "--caddy-cert cannot be combined with --no-caddy." >&2; exit 2; }
    WITH_CADDY=1
    CADDY_ARGS=(--cert "$CADDY_CERT" --key "$CADDY_KEY")
fi
[ "$INSTALL_MODE" != standard ] || [ "$NON_STANDARD" -eq 0 ] || { echo "--standard cannot be combined with --start or --no-start." >&2; exit 2; }
case "$SANDBOX_MODE" in ""|build|pull|none) ;; *) echo "--sandbox: build, pull or none." >&2; exit 2 ;; esac
case "$DB_MODE" in
    ""|sqlite|postgres-local|external) ;;
    postgres|postgresql) DB_MODE=postgres-local ;;
    mariadb|mariadb-local|mysql)
        echo "--db: MariaDB/MySQL is no longer supported (sqlite, postgres-local or external)." >&2; exit 2 ;;
    *) echo "--db: sqlite, postgres-local or external." >&2; exit 2 ;;
esac
# Configuration in place: config.json, or its link to the console folder (systemd services), even if unreadable from here.
config_present() { [ -f "$ROOT/config.json" ] || [ -L "$ROOT/config.json" ]; }
# conf_json CODE: Python CODE with conf(): config.json, or the file at the end of the only link that service install sets (to /etc/elpis/config), opened without following links or waiting (no FIFO, /dev/zero or device that acts on open), regular file, 4 MiB and 20 s at most.
conf_json() {
    timeout 20 python3 -I -c 'import json, os, stat, sys
def conf():
    p = sys.argv[1]
    if os.path.islink(p):
        if os.readlink(p) != "/etc/elpis/config/config.json":
            raise ValueError(p)
        p = os.readlink(p)
    fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_size > 64 << 20:
            raise ValueError(sys.argv[1])
        chunks = []
        while True:
            m = os.read(fd, 1 << 20)
            if not m:
                break
            chunks.append(m)
        return json.loads(b"".join(chunks))
    finally:
        os.close(fd)
'"$1" "$ROOT/config.json"
}
# Database still set to a removed engine (config.json, APP_DB_BACKEND): refused before any change.
DB_RETIRED="$( { printf '%s\n' "${APP_DB_BACKEND:-}"
    if config_present && command -v python3 >/dev/null; then
        # unreadable config: no retired backend detected here
        conf_json 'print((conf().get("database") or {}).get("backend") or "")' 2>/dev/null
    fi; } | tr -d ' ' | tr '[:upper:]' '[:lower:]' | grep -xE 'mysql|mariadb' | head -n1)"
if [ -n "$DB_RETIRED" ]; then
    echo "Database '$DB_RETIRED': MariaDB/MySQL is no longer supported. With the previous Elpis version, move off it first (admin console › Database › 'Go back to SQLite', or ./elpis db transfer then ./elpis db use to PostgreSQL), then rerun the installation (docs/operations/upgrading.md)." >&2
    exit 2
fi
if [ -n "$OFFLINE_DIR" ]; then
    OFFLINE_DIR="$(cd "$OFFLINE_DIR" 2>/dev/null && pwd -P)" \
        || { echo "Offline folder not found." >&2; exit 2; }
fi
INTERACTIVE=1
{ [ "$ASSUME_YES" -eq 1 ] || [ ! -t 0 ] || [ "$DRY_RUN" -eq 1 ]; } && INTERACTIVE=0

# Options of configure for the screen and the log: secret values masked.
masked_args() {
    local a mask=0 out=()
    for a in "$@"; do
        if [ "$mask" -eq 1 ]; then out+=("********"); mask=0; continue; fi
        case "$a" in
            --llm-api-key|--cloud-api-key|--admin-password) out+=("$a"); mask=1 ;;
            --llm-api-key=*|--cloud-api-key=*|--admin-password=*) out+=("${a%%=*}=********") ;;
            *) out+=("$a") ;;
        esac
    done
    printf '%s' "${out[*]}"
}

# Messages without control characters (C0 except tab, DEL, C1): a name chosen by a service adds no line or sequence to the terminal or the log.
_clean() { local LC_ALL=C c1=$'\xc2[\x80-\x9f]' c0=$'[\x01-\x08\x0a-\x1f\x7f]'; MSG="${*//$c1/?}"; MSG="${MSG//$c0/?}"; }
info() { local MSG; _clean "$@"; printf '\033[1;34m[install]\033[0m %s\n' "$MSG"; }
ok()   { local MSG; _clean "$@"; printf '\033[1;32m[  ok   ]\033[0m %s\n' "$MSG"; }
warn() { local MSG; _clean "$@"; printf '\033[1;33m[ warn  ]\033[0m %s\n' "$MSG" >&2; }
die()  { local MSG; _clean "$@"; printf '\033[1;31m[ error ]\033[0m %s\n' "$MSG" >&2; exit 1; }
# systemd units with one account per service installed (ELPIS_COMPTES=separes in main, admin or toolhost).
separate_units_installed() { grep -qsx 'Environment="ELPIS_COMPTES=separes"' /etc/systemd/system/elpis-{main,admin,toolhost}.service; }

# Data folder outside the code folder: asked for on the command line, or named in .env.
data_elsewhere() { [ -n "$NEW_DATA_DIR" ] || env_sets ELPIS_DATA_DIR; }
# env_sets NAME: .env sets NAME (line that is not a comment, export allowed).
env_sets() { grep -qsE "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=" "$ROOT/.env"; }

# ── Log ──────────────────────────────────────────────────────────────────────
# install_log_path: path of the log: as root, /var/log/elpis-install.log; otherwise logs/install.log of the data left in the code, else .install.log at the root (alone for a new instance, under one account per service or with the data elsewhere: logs/ is never created in the code); the folder of this account (root: root's) closed to writing for others (the private group of the account allowed, umask 002), regular file of this account with a single link, created 0600: never a link a service would have planted to ld.so.preload or authorized_keys; everything refused: nothing, log disabled.
install_log_path() {
    local d f me mask refused=""; me="$(id -u)"
    if [ "$me" -eq 0 ]; then set -- /var/log/elpis-install.log; mask=8#002
    elif separate_units_installed || data_elsewhere || [ ! -d "$ROOT/logs" ]; then set -- "$ROOT/.install.log"; mask=8#022
    else set -- "$ROOT/logs/install.log" "$ROOT/.install.log"; mask=8#022; fi
    for f in "$@"; do
        d="${f%/*}"; refused+="${refused:+, }$f"
        [ -d "$d" ] && [ ! -L "$d" ] && [ "$(stat -c %u -- "$d")" = "$me" ] || continue
        [ $(( 8#$(stat -c %a -- "$d") & mask )) -eq 0 ] || { [ "$me" -ne 0 ] && [ "$(stat -c %G -- "$d")" = "$(id -un)" ] \
            && [ $(( 8#$(stat -c %a -- "$d") & 8#002 )) -eq 0 ]; } || continue
        if [ -e "$f" ] || [ -L "$f" ]; then
            [ -f "$f" ] && [ ! -L "$f" ] && [ "$(stat -c '%u %h' -- "$f")" = "$me 1" ] || continue
        else
            ( umask 077 && : >> "$f" ) || continue
        fi
        chmod 0600 -- "$f" && printf '%s\n' "$f" && return 0
    done
    warn "Installation log disabled: $refused refused (folder of another account or open to others, link, special file or file with several links)."
    return 1
}
INSTALL_LOG=""
# Everything printed also goes to the log FILE (the wizard writes on /dev/tty: its screens and the passwords do not go there), filtered in one pass (deploy/droits.py filtre): text coming from services writes no escape sequence there; interactive installation at the terminal: displayed by deploy/progress.py (progress screen after the wizard), log kept even if it stops; filters started from a private copy, removed when they end: the move of the repository by the standard installation does not touch them.
start_logging() {
    local filters=(droits.py) d=""
    if ! command -v python3 >/dev/null 2>&1; then exec > >(tee -a "$1") 2>&1; return; fi
    [ -t 1 ] && [ "$INTERACTIVE" -eq 1 ] && [ "$PLAIN" -eq 0 ] && filters+=(progress.py tui.py)
    d="$(mktemp -d)" && (cd -- "$ROOT/deploy" && cp -- "${filters[@]}" "$d/") \
        || { [ -z "$d" ] || rm -rf -- "$d"; die "Installation log: filters not copied to a temporary folder (see above); nothing is installed."; }
    if [ "${#filters[@]}" -gt 1 ] && progress_prepare; then
        exec > >(python3 -I "$d/droits.py" filtre | tee -i -p -a "$1" \
            | python3 -I "$d/progress.py" --log "$1" --ack-dir "$PROGRESS_ACK"; rm -rf -- "$d") 2>&1
    else exec > >(python3 -I "$d/droits.py" filtre | tee -a "$1"; rm -rf -- "$d") 2>&1; fi
}
# progress_prepare: acknowledgement folder (0700) and marker key, set all or nothing.
progress_prepare() {
    local d c
    d="$(mktemp -d)" || return 1
    c="$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
    if [ "${#c}" -eq 16 ] && ( umask 077 && printf '%s' "$c" > "$d/key" ); then PROGRESS_ACK="$d"; PROGRESS_KEY="$c"; return 0; fi
    rm -rf -- "$d"
    return 1
}
# Progress screen: PROGRESS=1 once its plan is announced; its markers "== ... == [key]" go through the output (and the log), in line order; the key (0700 acknowledgement folder) tells them from an output that would imitate them.
PROGRESS=0; PROGRESS_N=0; PROGRESS_ACK=""; PROGRESS_KEY=""; PROGRESS_STTY=""
progress_marker() { printf '== %s == [%s]\n' "$1" "$PROGRESS_KEY"; }
progress_step()   { [ "$PROGRESS" -eq 0 ] || progress_marker "Step: $1"; }
progress_pause()  { [ "$PROGRESS" -eq 0 ] || progress_wait "Question on screen"; }
progress_resume() { [ "$PROGRESS" -eq 0 ] || { progress_marker "Installation continues"; progress_plan; }; }
progress_summary() { [ "$PROGRESS" -eq 0 ] || progress_marker Summary; }
progress_text()   { [ "$PROGRESS" -eq 0 ] || progress_wait "Text"; }
progress_end()    { [ "$PROGRESS" -eq 0 ] || { PROGRESS=0; progress_wait End; }; }
# progress_wait MARKER: numbered marker, awaited while the screen gives the terminal back; screen silent for 5 s: terminal restored as at the start, no more screen.
progress_wait() {
    local i
    PROGRESS_N=$((PROGRESS_N + 1))
    progress_marker "$1 ($PROGRESS_N)"
    for ((i = 0; i < 100; i++)); do [ -e "$PROGRESS_ACK/ack-$PROGRESS_N" ] && return 0; sleep 0.05; done
    PROGRESS=0
    { printf '\033[0m\033[?25h\033[?1049l'; stty "${PROGRESS_STTY:-sane}"
      printf '\n  Progress screen stopped: the full output of the installation is in %s.\n' "${INSTALL_LOG:-its log}"; } 2>/dev/null </dev/tty >/dev/tty  # no terminal left: nothing to restore
    return 1
}
# Acknowledgement folder inherited from the rerun: folder of this account, 0700, not a link; otherwise no screen.
progress_dir_safe() { [ -d "$1" ] && [ ! -L "$1" ] && [ "$(stat -c '%u %a' -- "$1")" = "$(id -u) 700" ]; }
# Rerun of the standard installation from its folder: outputs already filtered and logged by the first pass, same log; reopened if the move copied it (other file system: log followed until then deleted).
if [ -n "${ELPIS_INSTALL_RELANCE+x}" ]; then
    INSTALL_LOG="${ELPIS_JOURNAL_HERITE:-}"; INSTALL_MODE=standard; MOVED=1; [ -n "$AFTER" ] || AFTER=service
    if [ -n "${ELPIS_SUIVI_ACQUIT:-}" ] && progress_dir_safe "$ELPIS_SUIVI_ACQUIT"; then
        PROGRESS_ACK="$ELPIS_SUIVI_ACQUIT"; PROGRESS_KEY="$(cat -- "$PROGRESS_ACK/key" 2>/dev/null)"  # no key file: empty, the progress screen stays off
    fi
    [ "${ELPIS_JOURNAL_ROUVRIR:-0}" != 1 ] || [ -z "$INSTALL_LOG" ] || start_logging "$INSTALL_LOG"
    info "Standard installation: repository moved from ${ELPIS_DEPLACE_DE:-?} to $ROOT; the installation continues from there (afterwards: cd $ROOT)."
    unset ELPIS_INSTALL_RELANCE ELPIS_JOURNAL_HERITE ELPIS_JOURNAL_ROUVRIR ELPIS_APPEL_HERITE ELPIS_DEPLACE_DE ELPIS_SUIVI_ACQUIT
elif [ "$DRY_RUN" -eq 0 ] && INSTALL_LOG="$(install_log_path)"; then
    { echo; echo "===== install.sh $(date -Is) $(masked_args "$@") ====="; } >> "$INSTALL_LOG"
    start_logging "$INSTALL_LOG"
fi
WARNINGS=()
note_warn() { warn "$*"; WARNINGS+=("$*"); }
# --dry-run: reasons that would stop the real installation; what sudo would do there, required or not.
DRY_BLOCKERS=(); DRY_SUDO_REQUIRED=(); DRY_SUDO_OPTIONAL=(); DRY_SKIP_OPTIONS=(); DRY_NETWORK=()
report_blocker() { warn "$*"; DRY_BLOCKERS+=("$*"); }
have() { command -v "$1" >/dev/null 2>&1; }
# Word in single quotes for sh -c.
quote_sh() { printf "'%s'" "${1//\'/\'\\\'\'}"; }

# ask_yn QUESTION DEFAULT(0|1) → 0/1 on stdout
ask_yn() {
    local q="$1" d="$2" hint a
    if [ "$INTERACTIVE" -eq 0 ]; then echo "$d"; return; fi
    [ "$d" -eq 1 ] && hint="Y/n" || hint="y/N"
    while :; do
        read -r -p "  $q [$hint]: " a </dev/tty >&2 || a=""
        case "${a,,}" in
            "") echo "$d"; return ;;
            y|yes|o|oui) echo 1; return ;;
            n|no|non) echo 0; return ;;
        esac
    done
}
# ask_choice QUESTION DEFAULT VAL1:LABEL1 VAL2:LABEL2 ... → value
ask_choice() {
    local q="$1" d="$2"; shift 2
    if [ "$INTERACTIVE" -eq 0 ]; then echo "$d"; return; fi
    local i=1 di=1 opt vals=() a
    printf '  %s\n' "$q" >&2
    for opt in "$@"; do
        vals+=("${opt%%:*}")
        [ "${opt%%:*}" = "$d" ] && di=$i
        printf '    %d) %s\n' "$i" "${opt#*:}" >&2
        i=$((i+1))
    done
    while :; do
        read -r -p "  Choice [$di]: " a </dev/tty >&2 || a=""
        a="${a:-$di}"
        if [[ "$a" =~ ^[0-9]+$ ]] && [ "$a" -ge 1 ] && [ "$a" -le "${#vals[@]}" ]; then
            echo "${vals[$((a-1))]}"; return
        fi
    done
}

# Cleanup: the answers file holds secrets (passwords, API key); the Node.js archive was only used for this installation.
ANSWERS=""; SUDO_KEEPALIVE=""; ELPIS_NODE_CACHE=""
# Ctrl-C ignored here (a second press would leave the answers, secrets included); secrets first, then the progress screen.
cleanup() {
    trap '' INT
    [ -n "$SUDO_KEEPALIVE" ] && kill "$SUDO_KEEPALIVE" 2>/dev/null  # keep-alive already gone is fine
    [ -n "$ANSWERS" ] && rm -rf -- "${ANSWERS%/*}"
    [ -n "$ELPIS_NODE_CACHE" ] && rm -rf "$ELPIS_NODE_CACHE"
    progress_end
    [ -n "$PROGRESS_ACK" ] && rm -rf -- "$PROGRESS_ACK"
    return 0
}
trap cleanup EXIT

# =============================================================================
#  0. System
# =============================================================================
OS_ID=""; OS_VER=""; OS_NAME="unknown"
# PREREQUIS_OS_RELEASE: the same file as deploy/apt-prerequisites.sh (the tests simulate another system there).
if [ -r "${PREREQUIS_OS_RELEASE:-/etc/os-release}" ]; then
    # shellcheck disable=SC1090,SC1091
    . "${PREREQUIS_OS_RELEASE:-/etc/os-release}"
    OS_ID="${ID:-}"; OS_VER="${VERSION_ID:-}"; OS_NAME="${PRETTY_NAME:-$OS_ID $OS_VER}"
fi
os_supported() {
    case "$OS_ID:$OS_VER" in
        debian:12|debian:13|ubuntu:24.04) return 0 ;;
    esac
    return 1
}

echo
info "=== Installing Elpis in $ROOT ==="
info "System: $OS_NAME"
if ! os_supported; then
    warn "Untested system: Debian 12/13 and Ubuntu 24.04 are supported."
    warn "On another system, install the equivalent of deploy/apt-prerequisites.txt, then rerun with --skip-system."
    if [ "$DO_SYSTEM" -eq 1 ] && [ "$DRY_RUN" -eq 1 ]; then
        report_blocker "Unsupported system: without --skip-system, the installation asks whether to continue (--yes: no)."
    elif [ "$DO_SYSTEM" -eq 1 ] && [ "$(ask_yn "Continue anyway?" 0)" -eq 0 ]; then
        exit 1
    fi
fi

# =============================================================================
#  0a. Privileges — checked BEFORE any question
# =============================================================================
# Account of the units of an earlier version under a single account (User= of main, admin or toolhost): kept without ELPIS_USER until they move to one account per service (sudo ./elpis service install).
unit_account() {
    local f
    separate_units_installed && return 0
    for f in /etc/systemd/system/elpis-{main,admin,toolhost}.service; do
        [ -f "$f" ] && { sed -n 's/^User=//p' "$f" | tail -n 1; return 0; }
    done
}
# Account of the application as root, never root: ELPIS_USER, units of an earlier version, sudo, owner of the repository, then for a repository of root the account that opened the session (su - keeps it: logname); empty if none.
application_account() {
    local c="${ELPIS_USER:-${UNIT_ACCOUNT:-${SUDO_USER:-}}}"
    { [ -n "$c" ] && [ "$c" != root ]; } || c="$(stat -c %U "$ROOT")"
    [ "$c" != root ] || c="$(logname 2>/dev/null)" || c=""  # no login name (no terminal): none
    [ "$c" = root ] || printf '%s\n' "$c"
}
# Normal user: sudo is requested now, once, then kept alive
# for the whole installation (building the image takes longer than the
# 15 min life of a sudo token, and the following system steps failed).
# Root (sudo ./install.sh, or su -): the application runs under application_account.
SUDO=""; AS_ROOT=0; ADMIN_OK=0; APP_USER="$(id -un)"; APP_HOME="${HOME:-}"
UNIT_ACCOUNT="$(unit_account)"
if [ "$(id -u)" -eq 0 ]; then
    AS_ROOT=1; ADMIN_OK=1
    APP_USER="$(application_account)"
    [ -n "$APP_USER" ] || die "Started as root without an account to run Elpis (repository of root, session opened as root). Clone the repository with a normal account, or name one: ELPIS_USER=name ./install.sh"
    id "$APP_USER" >/dev/null 2>&1 || die "Account \"$APP_USER\" missing from this machine: ELPIS_USER=name ./install.sh, with an existing account."
    APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
    info "Run as root: system steps as root, application under '$APP_USER'."
elif have sudo; then
    if [ "$DRY_RUN" -eq 1 ]; then
        ADMIN_OK=1     # sudo would be requested: never called in --dry-run
    else
        info "Administrator rights: sudo is requested now, once."
        # sudo -n true first: NOPASSWD in sudoers.d and sudo group (cloud images), sudo -v still demands a password (verifypw).
        if sudo -n true 2>/dev/null || sudo -v; then
            ADMIN_OK=1; SUDO="sudo"
            # Outside the outputs of the script: its "sleep" holds neither the log nor a pipe after the end.
            ( while kill -0 "$$" 2>/dev/null; do sudo -n -v 2>/dev/null; sleep 60; done ) >/dev/null 2>&1 &  # keep-alive: a failed refresh surfaces at the next sudo call
            SUDO_KEEPALIVE=$!
        fi
    fi
fi
if [ "$ADMIN_OK" -eq 0 ]; then
    if have sudo; then warn "sudo refused: no administrator rights."; else warn "sudo missing: no administrator rights."; fi
    if [ "$INTERACTIVE" -eq 1 ]; then
        go=""
        if [ "$PLAIN" -eq 0 ] && have python3; then
            go="$(python3 "$ROOT/deploy/wizard.py" ask --title "Elpis installation" \
                --question "No administrator rights (sudo $(have sudo && echo refused || echo missing))." \
                "quit:Stop:rerun from a sudoer account, or sudo ./install.sh" \
                "limited:Continue without:apt packages already installed; Caddy, local database and services disabled")" \
                || go=quit
        else
            [ "$(ask_yn "Continue WITHOUT administrator rights? (apt packages to install beforehand; Caddy, local database and systemd services disabled)" 0)" -eq 1 ] && go=limited
        fi
        [ "$go" = limited ] || die "Installation stopped: rerun from an account allowed to use sudo, or with 'sudo ./install.sh'."
    else
        needs=()
        [ "$WITH_CADDY" = 1 ] && needs+=("Caddy")
        [ "$DB_MODE" = postgres-local ] && needs+=("local database")
        [ "$AFTER" = service ] && needs+=("systemd services")
        if [ "${#needs[@]}" -gt 0 ]; then
            [ "$DRY_RUN" -eq 1 ] || die "No administrator rights, but the installation needs them for: ${needs[*]}. Run with sudo, or remove those options."
            report_blocker "No administrator rights (sudo missing), but the installation needs them for: ${needs[*]}."
        fi
    fi
fi

# =============================================================================
#  0b. System prerequisites — apt packages installed by apt-get
# =============================================================================
# install.sh option that removes the component of a group of deploy/apt-prerequisites.txt.
option_to_skip() {
    case "$1" in
        sandbox) echo "--sandbox none" ;;
        https) echo "--no-caddy" ;; postgresql-local) echo "--db sqlite" ;;
        host-build) echo "--offline <package of this version>" ;;
    esac
}

# Missing apt packages of the given groups, on one line: "none", or their number and names.
apt_summary() {
    local missing=() groups=() l list=""
    mapfile -t groups < <(apt_groups "$@")
    mapfile -t missing < <(prerequisite_missing "${groups[@]}")
    [ "${#missing[@]}" -gt 0 ] || { echo none; return 0; }
    for l in "${missing[@]}"; do list+="${list:+, }$(prerequisite_label "$l")"; done
    echo "${#missing[@]}: $list"
}

# --dry-run: the apt-get commands that would run, with the names the repositories offer (apt-cache, read only).
apt_dry_run() {
    local groups=() choices=() packages=() absent=() c l
    while [ "$1" != -- ]; do groups+=("$1"); shift; done; shift
    mapfile -t choices < <(prerequisite_choice "$@")
    for c in "${choices[@]}"; do
        case "$c" in "!"*) l="${c#!}"; absent+=("$(prerequisite_label "$l")"); c="${l%% *}" ;; esac
        case " ${packages[*]} " in *" $c "*) ;; *) packages+=("$c") ;; esac
    done
    step "apt packages (groups ${groups[*]}): $# missing, apt-get update then apt-get install --no-install-recommends ${packages[*]}"
    if ! compgen -G "/var/lib/apt/lists/*Packages*" >/dev/null; then
        info "apt lists empty: names confirmed by apt-get update (here, the first form of each 'a | b')."
    elif [ "${#absent[@]}" -gt 0 ]; then
        warn "Absent from the current apt lists: ${absent[*]} (apt-get update will refresh them; otherwise the installation will stop)."
    fi
    for l in "${groups[@]}"; do
        [ -n "$(option_to_skip "$l")" ] && [ -n "$(prerequisite_missing "$l")" ] && DRY_SKIP_OPTIONS+=("$(option_to_skip "$l")")
    done
    [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIRED+=("apt packages")
    DRY_NETWORK+=("apt repositories (or LAN mirror)")
}

# Missing apt packages of the given groups: installed; without rights, with --no-apt or if apt fails, list, command, then stop (--dry-run: display only).
install_prerequisites() {
    [ "$DO_SYSTEM" -eq 1 ] || return 0
    if ! have dpkg-query; then
        note_warn "dpkg-query missing: system prerequisites neither checked nor installed (deploy/apt-prerequisites.txt)."
        return 0
    fi
    local missing=() groups=() others=() required=() skips=() l reason=""
    mapfile -t groups < <(apt_groups "$@")
    for l in "$@"; do [ "$l" = base ] || prerequisite_os_known || others+=("$l"); done
    [ "${#others[@]}" -eq 0 ] \
        || note_warn "Package names of Debian 12/13 and Ubuntu 24.04: on $OS_NAME, only the base is installed; install the equivalent of the groups ${others[*]} (deploy/apt-prerequisites.txt)."
    if [[ " $* " == *" fonts "* ]] && [ -n "$OFFLINE_DIR" ] && [ "$DRY_RUN" -eq 0 ] && [ "$DO_APT" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && [ -n "$(prerequisite_missing fonts)" ]; then
        apt_from_package "$OFFLINE_DIR" || warn "Fonts of the offline package not installed (see above)."
    fi
    mapfile -t missing < <(prerequisite_missing "${groups[@]}")
    if [ "${#missing[@]}" -eq 0 ]; then
        if [ "$DRY_RUN" -eq 1 ]; then step "apt packages (groups ${groups[*]}): all present, nothing to install"
        else ok "System prerequisites present (apt packages: ${groups[*]})."; fi
        return 0
    fi
    if [ "$DO_APT" -eq 0 ]; then reason="--no-apt"
    elif [ "$ADMIN_OK" -eq 0 ]; then reason="no administrator rights"
    elif ! have apt-get; then reason="apt-get missing"
    elif [ "$DRY_RUN" -eq 1 ]; then
        apt_dry_run "${groups[@]}" -- "${missing[@]}"
        return 0
    else
        info "System packages to install (groups ${groups[*]}), by apt-get: $(apt_summary "${groups[@]}")"
        APT_NOT_FOUND=()
        apt_install "${missing[@]}"
        mapfile -t missing < <(prerequisite_missing "${groups[@]}")
        if [ "${#missing[@]}" -eq 0 ]; then
            ok "System packages installed (groups ${groups[*]})."
            return 0
        fi
        reason="apt-get"
    fi
    for l in "${groups[@]}"; do
        [ -n "$(option_to_skip "$l")" ] && [ -n "$(prerequisite_missing "$l")" ] && skips+=("$(option_to_skip "$l")")
        [ "$l" = fonts ] || required+=("$l")
    done
    [ "$DRY_RUN" -eq 0 ] || step "apt packages (groups ${groups[*]}): ${#missing[@]} missing, NOT installed ($reason)"
    if [ -z "$(prerequisite_missing ${required[@]+"${required[@]}"})" ]; then
        note_warn "Fonts missing ($reason): Office previews and PDF unavailable until: $(prerequisite_command "${missing[@]}")"
        return 0
    fi
    warn "Missing system packages (deploy/apt-prerequisites.txt, groups: ${groups[*]}):"
    for l in "${missing[@]}"; do printf '    %s\n' "$(prerequisite_label "$l")" >&2; done
    if [ "$reason" = apt-get ]; then
        if [ "$APT_UPDATE_FAILED" -eq 1 ]; then
            warn "apt-get update failed (network, mirror or apt sources: see above): the packages could not be looked up."
        elif [ "${#APT_NOT_FOUND[@]}" -gt 0 ]; then
            warn "Not found in the apt repositories of this machine: ${APT_NOT_FOUND[*]}$([ "$OS_ID" = ubuntu ] && echo " (universe repository enabled?)")."
        fi
        warn "apt-get did not install them (see above)$([ -n "$OFFLINE_DIR" ] && echo "; offline, apt goes through the LAN mirror or the OS media: check /etc/apt/sources.list.d"); install them, then rerun ./install.sh:"
    else
        warn "Install them, then rerun ./install.sh (offline, apt goes through the LAN mirror or the OS media):"
    fi
    printf '    %s\n' "$(prerequisite_command "${missing[@]}")" >&2
    [ "${#skips[@]}" -eq 0 ] || warn "or rerun without the component concerned: ${skips[*]}"
    warn "or with --skip-system, if they are installed another way."
    if [ "$DRY_RUN" -eq 1 ]; then report_blocker "Missing system prerequisites ($reason): nothing would be installed."; return 0; fi
    if [ "$reason" = apt-get ]; then die "Missing system prerequisites: apt-get failed."; fi
    die "Missing system prerequisites ($reason): nothing was installed."
}
# "Other" bits of a path (0 if unreadable).
other_bits() { echo $(( 8#$(stat -c %a -- "$1" 2>/dev/null || echo 0) & 7 )); }
# What closes the repository to the service accounts: the first folder, from the repository up to "/", they cannot traverse (as ./elpis does), otherwise the repository if its code is unreadable to them; failure if nothing.
repo_closed() {
    local d="$ROOT"
    while [ $(( $(other_bits "$d") & 1 )) -ne 0 ]; do
        [ "$d" = / ] && { [ $(( $(other_bits "$ROOT/elpis") & 4 )) -ne 0 ] && return 1; echo "$ROOT"; return 0; }
        d="$(dirname -- "$d")"
    done
    echo "$d"
}
# Reminder after the move of the standard installation: where the repository is now.
moved_here() { [ "$MOVED" -eq 0 ] || echo "; the repository is now in $ROOT (cd $ROOT)"; }
# Folder of the standard installation: ELPIS_DOSSIER_INSTALL (/opt/elpis), normalized without following links if absolute.
install_target() { local c="${ELPIS_DOSSIER_INSTALL:-/opt/elpis}"; case "$c" in /*) realpath -ms -- "$c" ;; *) printf '%s\n' "$c" ;; esac; }
# Reason this folder is refused (nothing if it fits): absolute path outside the repository, absent or empty folder; folders above it, links followed, traversable by the service accounts and not writable by everyone (except sticky).
target_refusal() {
    local c="$1" r d m
    case "$c" in /?*) ;; *) echo "$c is not an absolute path"; return 0 ;; esac
    r="$(realpath -m -- "$c")"
    case "$r/" in "$ROOT"/*) echo "$c is inside the repository"; return 0 ;; esac
    case "$ROOT/" in "$r"/*) echo "$c contains the repository"; return 0 ;; esac
    if [ -e "$c" ] || [ -L "$c" ]; then
        { [ -d "$c" ] && [ ! -L "$c" ] && [ -z "$(ls -A -- "$c" 2>/dev/null)" ]; } || { echo "$c already exists and is not an empty folder"; return 0; }  # unreadable folder reads as empty; the later write fails with its own error
    fi
    d="$(dirname -- "$r")"
    while [ ! -e "$d" ]; do d="$(dirname -- "$d")"; done
    while :; do
        m=$(( 8#$(stat -c %a -- "$d" 2>/dev/null || echo 0) ))  # unreadable folder: mode 0, refused below
        [ $(( m & 1 )) -ne 0 ] || { echo "$d cannot be traversed by the service accounts"; return 0; }
        [ $(( m & 8#1002 )) -ne 2 ] || { echo "$d is writable by all accounts"; return 0; }
        [ "$d" = / ] && return 1
        d="$(dirname -- "$d")"
    done
}
# Standard installation: folder checked first (target_refusal), venv/ of an interrupted pass removed (stale paths), repository moved, then install.sh rerun from there, same options (option paths made absolute, those of the repository followed), same log.
move_to_standard_dir() {
    local target parent s="" a pending="" ended=0 args=() call_dir="$CALL_DIR" log reopen=0 refused inode="" ack
    target="$(install_target)"; parent="$(dirname -- "$target")"
    [ "$AS_ROOT" -eq 1 ] || s=sudo
    [ "$MOVED" -eq 0 ] || die "Standard installation: $target is not accessible to the service accounts ($closed); nothing is installed. Choose a folder they can traverse: ELPIS_DOSSIER_INSTALL=/other/folder ./install.sh --standard."
    ! refused="$(target_refusal "$target")" || die "Standard installation: $refused; nothing is installed. Free it, or choose another folder (ELPIS_DOSSIER_INSTALL=/other/folder), then rerun ./install.sh."
    [ ! -d "$target" ] || $s rmdir -- "$target" || die "Standard installation: $target not removed (see above); nothing is installed."
    [ ! -d "$ROOT/venv" ] || $s rm -rf -- "$ROOT/venv" || die "Standard installation: $ROOT/venv not removed (see above); nothing is installed."
    [ -d "$parent" ] || $s sh -c 'umask 022 && mkdir -p -- "$1"' sh "$parent" || die "Standard installation: $parent not created (see above); nothing is installed."
    case "$INSTALL_LOG" in "$ROOT"/*) inode="$(stat -c %d:%i -- "$INSTALL_LOG" 2>/dev/null)" ;; esac  # no log yet: empty inode, nothing to reopen
    $s mv -T -- "$ROOT" "$target" || die "Standard installation: repository not moved to $target (see above); nothing is installed."
    cd -- "$target" || die "Standard installation: $target inaccessible."
    for a in ${INSTALL_ARGS[@]+"${INSTALL_ARGS[@]}"}; do
        if [ "$ended" -eq 0 ]; then
            case "$pending" in --offline) a="--offline=$OFFLINE_DIR" ;; --caddy-cert) a="$CADDY_CERT" ;; --caddy-key) a="$CADDY_KEY" ;; esac
            case "$pending:$a" in
                :--) ended=1 ;;
                :--offline) pending="$a"; continue ;;
                :--caddy-cert|:--caddy-key) pending="$a" ;;
                :--offline=*) a="--offline=$OFFLINE_DIR" ;;
                *) pending="" ;;
            esac
        fi
        case "$a" in
            "$ROOT"|"$ROOT"/*) a="$target${a#"$ROOT"}" ;;
            --offline="$ROOT"|--offline="$ROOT"/*) a="--offline=$target${a#--offline="$ROOT"}" ;;
        esac
        args+=("$a")
    done
    case "$call_dir" in "$ROOT"|"$ROOT"/*) call_dir="$target${call_dir#"$ROOT"}" ;; esac
    case "$INSTALL_LOG" in "$ROOT"/*) log="$target${INSTALL_LOG#"$ROOT"}" ;; *) log="$INSTALL_LOG" ;; esac
    [ -z "$inode" ] || [ "$(stat -c %d:%i -- "$log" 2>/dev/null)" = "$inode" ] || reopen=1  # log missing: reopened
    ack="$PROGRESS_ACK"; PROGRESS_ACK=""
    cleanup; trap - EXIT INT
    ELPIS_INSTALL_RELANCE=1 ELPIS_JOURNAL_HERITE="$log" ELPIS_JOURNAL_ROUVRIR="$reopen" ELPIS_APPEL_HERITE="$call_dir" ELPIS_DEPLACE_DE="$ROOT" \
        ELPIS_SUIVI_ACQUIT="$ack" exec bash "$target/install.sh" ${args[@]+"${args[@]}"}
}
# First installation, start not chosen yet, services possible: the mode first, which fixes the folder (standard: one account per service, in the standard installation folder if needed; trial: under this account, ./elpis start).
if [ -z "$INSTALL_MODE" ] && [ -z "$AFTER" ] && [ "$INTERACTIVE" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && have systemctl \
        && ! config_present; then
    if [ "$(repo_closed)" ]; then where="repository moved to $(install_target)"; else where="in place, $ROOT"; fi
    q="Where and how to install Elpis?"
    standard_desc="Elpis starts with the machine; $where"; trial_desc="./elpis start on demand, under your account, no automatic start"
    rc=3
    if [ "$PLAIN" -eq 0 ] && have python3; then
        INSTALL_MODE="$(python3 "$ROOT/deploy/wizard.py" ask --title "Elpis installation" --question "$q" \
            "standard:Standard installation (recommended):$standard_desc" "trial:Trial in this folder:$trial_desc")"; rc=$?
    fi
    [ "$rc" -ne 3 ] || INSTALL_MODE="$(ask_choice "$q" standard "standard:Standard installation (recommended): $standard_desc" "trial:Trial in this folder: $trial_desc")"
    case "$INSTALL_MODE" in
        standard) AFTER=service ;;
        trial) AFTER=start ;;
        *) info "Installation canceled: nothing was changed."; exit 0 ;;
    esac
fi
# systemd services on a first installation, repository closed to the service accounts (home folder, 0700 on Debian): standard installation, moved; --service alone, stop before any installation, with the commands.
if [ "$AFTER" = service ] && [ "$ADMIN_OK" -eq 1 ] && ! config_present && closed="$(repo_closed)"; then
    target="$(install_target)"
    if [ "$closed" = "$ROOT" ]; then
        msg="One account per service is impossible from here: the code in $ROOT is not readable by the service accounts. Nothing is installed; rerun like this: chmod -R o+rX $(quote_sh "$ROOT") && cd $(quote_sh "$ROOT") && ./install.sh (same options)."
        [ "$DRY_RUN" -eq 1 ] || die "$msg"
        report_blocker "$msg"
    elif [ "$INSTALL_MODE" = standard ]; then
        if [ "$DRY_RUN" -eq 0 ]; then move_to_standard_dir
        elif refused="$(target_refusal "$target")"; then report_blocker "Standard installation: $refused; nothing would be installed."
        else info "Standard installation: the repository would be moved from $ROOT to $target, then the installation would continue from there."; fi
    else
        msg="One account per service is impossible from here: $closed is not accessible to the service accounts, which could not read the code. Nothing is installed; rerun with --standard instead of --service (same options): the repository is then moved to $target. Otherwise: ./install.sh --start (no service)."
        [ "$DRY_RUN" -eq 1 ] || die "$msg"
        report_blocker "$msg"
    fi
fi
# The base first: the wizard runs in Python (--dry-run: with the other groups, in its plan).
[ "$DRY_RUN" -eq 1 ] || install_prerequisites base
# Data folder of .env, or the one asked for: checked by ./elpis data-dir before anything is installed (--dry-run), created once the installation is confirmed.
set_data_dir() {
    data_elsewhere || return 0
    DATA_DIR="$(${NEW_DATA_DIR:+$SUDO} bash "$ROOT/elpis" data-dir ${NEW_DATA_DIR:+"$NEW_DATA_DIR" ${1:-}})" || die "Data folder refused (see above): nothing is installed$(moved_here)."
}
set_data_dir --dry-run

# Command of a user, run under the application account when the script
# runs as root (venv, Chromium, start).
as_app() {
    if [ "$AS_ROOT" -eq 1 ]; then
        runuser -u "$APP_USER" -- env HOME="$APP_HOME" USER="$APP_USER" LOGNAME="$APP_USER" PATH="$PATH" "$@"
    else
        "$@"
    fi
}
# Groups of the account this process does not have yet (added since the session was opened).
missing_groups() {
    local g
    for g in $(id -Gn "$APP_USER"); do id -Gn | tr ' ' '\n' | grep -qxF -- "$g" || echo "$g"; done
}

# =============================================================================
#  1. The choices: page-by-page wizard, line questions, or options alone
# =============================================================================
TUI=0
# Wizard answers (secrets included): private temporary folder (root only under sudo), never under user_db.
ANSWERS_PATH=""

ensure_python3() { have python3; }
preset_json() {
    python3 -c 'import json, sys
keys = ["with_caddy", "with_browser",
        "sandbox", "pull_ref", "db_mode", "after"]
print(json.dumps({k: v for k, v in zip(keys, sys.argv[1:]) if v}))' \
        "$WITH_CADDY" "$WITH_BROWSER" \
        "$SANDBOX_MODE" "$PULL_REF" "$DB_MODE" "$AFTER"
}
# Missing apt packages per group, as JSON, for the wizard summary (empty with --skip-system).
apt_json() {
    { [ "$DO_SYSTEM" -eq 1 ] && have dpkg-query; } || return 0
    local g l
    for g in $(apt_groups $(prerequisite_groups)); do
        while IFS= read -r l; do printf '%s\t%s\n' "$g" "$(prerequisite_label "$l")"; done < <(prerequisite_missing "$g")
    done | python3 -c 'import json, sys
missing = {}
for row in sys.stdin.read().splitlines():
    g, _, name = row.partition("\t")
    missing.setdefault(g, []).append(name)
print(json.dumps({"install": sys.argv[1] == "1", "missing": missing}))' \
        "$([ "$DO_APT" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && echo 1 || echo 0)"
}
run_wizard() {   # run_wizard [--in FILE] [--start PAGE] [--banner TEXT]
    [ -n "$ANSWERS_PATH" ] || ANSWERS_PATH="$(mktemp -d)/install-answers.json" || die "Temporary folder unavailable."
    ANSWERS="$ANSWERS_PATH"
    ELPIS_WIZ_ADMIN="$ADMIN_OK" ELPIS_WIZ_OFFLINE="$OFFLINE_DIR" ELPIS_WIZ_OS="$OS_NAME" ELPIS_WIZ_MODE="$INSTALL_MODE" \
    ELPIS_DATA_DIR="$DATA_DIR" ELPIS_WIZ_PRESET="$(preset_json)" ELPIS_WIZ_APT="$(apt_json)" \
    ELPIS_WIZ_CONFIGURE_ARGS="$(python3 -c 'import json, sys; print(json.dumps(sys.argv[1:]))' "${CONFIGURE_ARGS[@]}")" \
        python3 "$ROOT/deploy/wizard.py" install --out "$ANSWERS" "$@"
}
load_answers() {
    eval "$(python3 "$ROOT/deploy/wizard.py" export-sh "$ANSWERS")"
}

# One account per service, as root: neither the wizard (it reads config.json, which the console writes) nor config.json to decide: line questions; the configuration goes through ./elpis configure, under the console account.
if [ "$(id -u)" -eq 0 ] && separate_units_installed && [ "$INTERACTIVE" -eq 1 ] && [ "$PLAIN" -eq 0 ]; then
    PLAIN=1; info "One account per service, under sudo: line questions; the configuration wizard opens afterwards under the console account."
fi
if [ "$INTERACTIVE" -eq 1 ] && [ "$PLAIN" -eq 0 ] && ensure_python3; then
    run_wizard
    case $? in
        0) TUI=1; load_answers; DO_CONFIGURE="${DO_CONFIGURE:-1}" ;;
        1) info "Installation canceled: nothing was installed$(moved_here)."; exit 0 ;;
        *) warn "Wizard unavailable in this terminal: line questions." ;;
    esac
fi

# Sandbox proposed: on reinstall, the one in place (image elpis/sandbox or container elpis-sb-*, as the wizard does); Docker unreachable, build.
default_sandbox() {
    local image
    config_present || { echo build; return; }
    have docker || { echo none; return; }
    docker info >/dev/null 2>&1 || { echo build; return; }
    image="$("$ROOT/deploy/docker/sandbox/build_offline.sh" --print-image 2>/dev/null)"  # no image name: treated as absent
    if [ -n "$(docker images -q "${image%:*}" 2>/dev/null)" ] || [ -n "$(docker ps -aq --filter 'name=^elpis-sb-' 2>/dev/null)" ]; then
        echo build
    else
        echo none
    fi
}

if [ "$TUI" -eq 0 ]; then
    if [ "$INTERACTIVE" -eq 1 ]; then
        echo
        echo "  Optional components — Enter keeps the proposed answer."
    fi
    # Reinstall: the browser stays as it is, installed or not (its modules in services/browser/, or still in browser-service/ when the code before services/ installed them).
    [ -n "$WITH_BROWSER" ] || WITH_BROWSER="$(ask_yn "Browser service (Chromium driven in the sandbox: web browsing by the assistant)?" \
        "$(config_present && [ ! -d "$ROOT/services/browser/node_modules" ] && [ ! -d "$ROOT/browser-service/node_modules" ] && echo 0 || echo 1)")"
    if [ -z "$SANDBOX_MODE" ]; then
        SANDBOX_MODE="$(ask_choice "Docker sandbox image (terminal, code execution):" "$(default_sandbox)" \
            "build:build the image here (10 to 20 min, recommended)" \
            "pull:pull it from a registry (image already published)" \
            "none:no sandbox")"
    fi
    if [ "$SANDBOX_MODE" = pull ] && [ -z "$PULL_REF" ]; then
        if [ "$INTERACTIVE" -eq 1 ]; then
            read -r -p "  Image to pull (REGISTRY/IMAGE:TAG): " PULL_REF </dev/tty || true  # end of input: empty reference, refused later
        fi
        [ -n "$PULL_REF" ] || die "--sandbox pull: specify the image (--pull REGISTRY/IMAGE:TAG or ELPIS_SANDBOX_PULL_REF)."
    fi
    if [ -z "$DB_MODE" ]; then
        if config_present; then
            DB_MODE=keep                     # reinstall: the database does not change
        elif [ "$ADMIN_OK" -eq 1 ]; then
            DB_MODE="$(ask_choice "Database:" sqlite \
                "sqlite:SQLite file (recommended up to a few dozen users)" \
                "postgres-local:PostgreSQL on this machine (prepared; postgresql package required)" \
                "external:existing PostgreSQL server (questions follow)")"
        else
            DB_MODE="$(ask_choice "Database:" sqlite \
                "sqlite:SQLite file (recommended up to a few dozen users)" \
                "external:existing PostgreSQL server (questions follow)")"
        fi
    fi
    if [ "$ADMIN_OK" -eq 1 ]; then
        [ -n "$WITH_CADDY" ]  || WITH_CADDY="$(ask_yn "Caddy (HTTPS in front of the application)?" 0)"
    else
        WITH_CADDY=0     # its configuration needs root
    fi
    if [ -z "$DO_CONFIGURE" ]; then
        if config_present; then
            DO_CONFIGURE="$(ask_yn "Review the configuration (./elpis configure)?" 0)"
        else
            DO_CONFIGURE=1
        fi
    fi
    if [ -z "$AFTER" ]; then
        if [ "$INTERACTIVE" -eq 1 ] && have systemctl && [ "$ADMIN_OK" -eq 1 ]; then
            AFTER="$(ask_choice "Starting Elpis:" service \
                "service:systemd services (start at boot, recommended — sudo)" \
                "start:start now without a service (./elpis start)" \
                "none:later")"
        else
            AFTER=none
        fi
    fi
fi
# New instance under systemd units: data in /var/lib/elpis, where service install would move them, unless --data-dir.
if [ "$AFTER" = service ] && [ "$ADMIN_OK" -eq 1 ] && ! data_elsewhere && [ ! -e "$ROOT/user_db" ] && ! config_present; then
    NEW_DATA_DIR=/var/lib/elpis; set_data_dir --dry-run
fi
# Groups of deploy/apt-prerequisites.txt required by the chosen components.
APT_WANTED_GROUPS=(base fonts)
[ "$SANDBOX_MODE" != none ] && APT_WANTED_GROUPS+=(sandbox)
[ "${#CADDY_ARGS[@]}" -eq 0 ] || [ "$WITH_CADDY" -eq 1 ] || die "The requested Caddy certificate cannot be installed here (administrator rights required)."
[ "$WITH_CADDY" -eq 1 ] && APT_WANTED_GROUPS+=(https)
[ "$DB_MODE" = postgres-local ] && APT_WANTED_GROUPS+=(postgresql-local)
[ -z "$OFFLINE_DIR" ] && APT_WANTED_GROUPS+=(host-build)

# apt prerequisites of the summary: what will be done, then the missing packages (on several lines if needed).
APT_GROUPS_TXT="$(apt_groups "${APT_WANTED_GROUPS[@]}" | paste -sd' ')"
if [ "$DO_SYSTEM" -eq 0 ]; then APT_RECAP="neither checked nor installed (--skip-system)"
elif [ "$DO_APT" -eq 0 ]; then APT_RECAP="checked only, --no-apt ($APT_GROUPS_TXT)"
else APT_RECAP="installed by apt-get ($APT_GROUPS_TXT)"; fi
APT_PACKAGES=""
if [ "$DO_SYSTEM" -eq 1 ] && have dpkg-query; then
    APT_PACKAGES="$(printf '    System packages %s: %s\n' "$([ "$DO_APT" -eq 1 ] && echo "to install" || echo missing)" \
        "$(apt_summary "${APT_WANTED_GROUPS[@]}")" | fold -s -w 78 | sed -e 's/ *$//' -e '2,$s/^/        /')"
fi

yn() { [ "$1" -eq 1 ] && echo yes || echo no; }
cat <<EOF

  Summary
    Folder:            $ROOT
    Admin rights:      $([ "$AS_ROOT" -eq 1 ] && echo "root (application under $APP_USER)" || { [ "$ADMIN_OK" -eq 1 ] && echo "sudo$([ "$DRY_RUN" -eq 1 ] && echo " (requested at the start, not in --dry-run)")" || echo "none"; })
    Prerequisites:     $APT_RECAP
EOF
[ -z "$APT_PACKAGES" ] || printf '%s\n' "$APT_PACKAGES"
cat <<EOF
    Python:            venv/ + requirements.txt
    Core (Node.js):    Node ${NODE_VERSION:-?} in node/ + $([ -n "$OFFLINE_DIR" ] && echo "offline package bundle" || echo "npm ci, npm run build")
    Tool host:         $([ -n "$OFFLINE_DIR" ] && echo "offline package bundle" || echo "built in place (node-pty compiled)")
    Browser:           $(yn "$WITH_BROWSER")
    Sandbox:           $SANDBOX_MODE${PULL_REF:+ ($PULL_REF)}
    Database:          $([ "$DB_MODE" = keep ] && echo "unchanged" || echo "$DB_MODE")
    Caddy (HTTPS):     $(yn "$WITH_CADDY")
    Configuration:     $([ "$TUI" -eq 1 ] && echo "wizard answers" || yn "$DO_CONFIGURE")
    Start:             $AFTER
    Source:            ${OFFLINE_DIR:-online}
EOF
echo
STEP=0
step() { STEP=$((STEP+1)); printf '  %2d. %s\n' "$STEP" "$*"; }
# --dry-run offline: package parts without which the real installation would stop.
dry_offline_package() {
    local lacking=() f va="NODE_ASSET_$(uname -m)" name
    [ -d "$OFFLINE_DIR/wheels" ] || lacking+=(wheels/)
    name="${!va:-}"; name="${name%.tar.gz}-sans-npm.tar.gz"
    [ -z "${!va:-}" ] || [ "$("$ROOT/node/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ] \
        || [ -f "$OFFLINE_DIR/node/$name" ] || lacking+=("node/$name")
    for f in core/main.mjs core/construction.json toolhost/main.mjs toolhost/construction.json web/.vite/manifest.json; do
        [ -f "$OFFLINE_DIR/$f" ] || lacking+=("$f")
    done
    [ "${#lacking[@]}" -eq 0 ] \
        || report_blocker "Offline package $OFFLINE_DIR incomplete, missing: ${lacking[*]} (package of another version? make_release.sh)."
}

# Installation as services: the docker group is not given to the application account ("service install" gives it to the tool host unit).
docker_for_account() { [ "$AFTER" != service ]; }

# --dry-run: each step of the installation on this machine, in order, writing nothing and calling no sudo.
dry_run_plan() {
    local src="online" image="" v kept=()
    [ -n "$OFFLINE_DIR" ] && src="package $OFFLINE_DIR"
    echo
    info "--dry-run: what the installation would do, in order$([ "$ASSUME_YES" -eq 1 ] || echo " (default choices and options; in a terminal, without --yes, the wizard would ask for them)")"
    install_prerequisites "${APT_WANTED_GROUPS[@]}"
    if [ "$DO_SYSTEM" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && [ "$SANDBOX_MODE" != none ]; then
        if ! docker_for_account; then
            step "Docker: docker service started (systemd); docker group given by 'sudo ./elpis service install' (tool host unit)"
        elif id -nG "$APP_USER" 2>/dev/null | tr ' ' '\n' | grep -qx docker; then
            step "Docker: docker service started (systemd); $APP_USER already in the docker group"
        else
            step "Docker: docker service started (systemd); $APP_USER added to the docker group (effective at next login)"
        fi
        [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_OPTIONAL+=("docker service and group")
    fi
    if [ -x "$VENV/bin/python" ]; then v="venv/ kept"; else v="venv/ created by $PYBIN ($("$PYBIN" --version 2>/dev/null || echo "installed by apt"))"; fi
    [ -n "$OFFLINE_DIR" ] || DRY_NETWORK+=(PyPI)
    step "Python: $v, pip install -r requirements.txt ($([ -n "$OFFLINE_DIR" ] && echo "wheels from $OFFLINE_DIR/wheels" || echo PyPI))"
    if [ "$("$ROOT/node/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ]; then
        v="already in node/ (fingerprint rechecked)"
    else
        v="installed in node/ ($([ -n "$OFFLINE_DIR" ] && echo "$OFFLINE_DIR/node" || echo "official archive from nodejs.org, SHA-256 checksum"))"
        [ -n "$OFFLINE_DIR" ] || DRY_NETWORK+=(nodejs.org)
    fi
    step "Node.js $NODE_VERSION: $v"
    step "Core, tool host and frontend bundles ($src): $([ -f "$ROOT/apps/core/dist/main.mjs" ] && echo "kept if they match the sources, otherwise rebuilt" || echo "built") $([ -z "$OFFLINE_DIR" ] && echo "(npm ci, npm run build, npm of the archive removed afterwards)")"
    if [ -n "$OFFLINE_DIR" ]; then dry_offline_package; else DRY_NETWORK+=("npm registry"); fi
    [ "$DATA_DIR" = "$ROOT" ] || step "data folder: $DATA_DIR"
    case "$DB_MODE" in
        keep) step "Database: kept (config.json unchanged, user_db/ in place)" ;;
        sqlite) step "Database: SQLite (user_db/app.db, created at first start)" ;;
        postgres-local) step "Database: local PostgreSQL, service, role and database 'elpis' (sudo), then connection tested"
                        [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIRED+=("local PostgreSQL") ;;
        external) step "Database: existing server, connection tested before the next steps" ;;
    esac
    if [ "$WITH_BROWSER" -eq 1 ]; then
        step "Browser: services/browser, npm ci, service bundle and Chromium headless shell (Playwright$([ -n "$OFFLINE_DIR" ] && echo ", from $OFFLINE_DIR/browser"))"
        [ -n "$OFFLINE_DIR" ] || DRY_NETWORK+=("Playwright CDN")
    fi
    if [ "$SANDBOX_MODE" != none ]; then
        image="$("$ROOT/deploy/docker/sandbox/build_offline.sh" --print-image 2>/dev/null)"  # no image name: treated as absent
        if [ -n "$image" ] && docker image inspect "$image" >/dev/null 2>&1; then
            step "Sandbox image $image: already present"
        else
            case "$SANDBOX_MODE" in
                pull) step "Sandbox image $image: pulled from ${PULL_REF:-?}"; DRY_NETWORK+=("registry of ${PULL_REF:-?}") ;;
                *) step "Sandbox image $image: $([ -n "$OFFLINE_DIR" ] && echo "loaded from $OFFLINE_DIR/sandbox" || echo "built (10 to 20 min)")"
                   [ -n "$OFFLINE_DIR" ] || DRY_NETWORK+=("Docker Hub and Debian repositories (sandbox image)") ;;
            esac
        fi
    fi
    if [ "$WITH_CADDY" -eq 1 ]; then
        step "Caddy: HTTPS front end configured (deploy/caddy/install_caddy.sh, sudo)"
        [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIRED+=("Caddy")
    fi
    if [ "$DO_CONFIGURE" = 1 ]; then
        step "Configuration: ./elpis configure --yes${CONFIGURE_ARGS[*]:+ $(masked_args "${CONFIGURE_ARGS[@]}")} (config.json, .env, mcp.json)"
    elif config_present; then
        step "Configuration: kept (config.json and .env unchanged; mcp.json follows the version: relay, tool families)"
    fi
    case "$AFTER" in
        service) step "Start: systemd services (sudo ./elpis service install)"
                 [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIRED+=("systemd services") ;;
        start)   step "Start: ./elpis start" ;;
        *)       step "Start: none (./elpis start or sudo ./elpis service install afterwards)" ;;
    esac
    if config_present; then
        [ "$DO_CONFIGURE" = 1 ] || kept+=(config.json)
        [ -e "$ROOT/.env" ] && kept+=(.env)
        [ -d "$DATA_DIR/user_db" ] && kept+=("user_db/ (database$([ -f "$DATA_DIR/user_db/app.db" ] && echo " SQLite app.db"), tokens)")
        [ -d "$DATA_DIR/user_sandboxes" ] && kept+=(user_sandboxes/)
        info "Existing installation, kept as is: $(printf '%s, ' "${kept[@]}" | sed 's/, $//')$([ -f "$ROOT/mcp.json" ] && echo "; mcp.json updated (relay, tool families)")."
        [ "$ASSUME_YES" -eq 1 ] \
            || info "Without --yes, in a terminal, ./install.sh would reopen the wizard, prefilled with this configuration, and apply it again (./elpis configure)."
    fi
    [ "${#DRY_NETWORK[@]}" -eq 0 ] || info "Network required: $(printf '%s, ' "${DRY_NETWORK[@]}" | sed 's/, $//')."
}

if [ "$DRY_RUN" -eq 1 ]; then
    dry_run_plan
    if [ "${#DRY_SUDO_REQUIRED[@]}" -gt 0 ] || [ "${#DRY_SUDO_OPTIONAL[@]}" -gt 0 ]; then
        info "sudo would be requested at the start (never in --dry-run)${DRY_SUDO_REQUIRED[*]:+, required for: ${DRY_SUDO_REQUIRED[*]}}${DRY_SUDO_OPTIONAL[*]:+; without it, skipped: ${DRY_SUDO_OPTIONAL[*]}}."
        if [ "${#DRY_SUDO_REQUIRED[@]}" -gt 0 ] && ! id -nG | tr ' ' '\n' | grep -qxE 'sudo|admin|wheel'; then
            report_blocker "Account $(id -un) is not in the sudo, admin or wheel groups: sudo will probably be refused (sudoers not read), but it is required for: ${DRY_SUDO_REQUIRED[*]}$([ "${#DRY_SKIP_OPTIONS[@]}" -eq 0 ] || echo " (or without the component: ${DRY_SKIP_OPTIONS[*]})")."
        fi
    fi
    echo
    if [ "${#DRY_BLOCKERS[@]}" -gt 0 ]; then
        warn "--dry-run: the real installation would stop (${#DRY_BLOCKERS[@]} reason(s)); nothing was changed:"
        for w in "${DRY_BLOCKERS[@]}"; do warn "  - $w"; done
        exit 1
    fi
    ok "--dry-run: the installation could run to the end; nothing was changed."
    exit 0
fi
# The wizard has already had its summary confirmed.
if [ "$TUI" -eq 0 ] && [ "$INTERACTIVE" -eq 1 ] && [ "$(ask_yn "Start the installation?" 1)" -eq 0 ]; then
    info "Cancelled$(moved_here)."
    exit 0
fi
set_data_dir
# Progress screen: after the wizard, if sudo will not ask for a password again; its steps, in the order of what follows.
progress_start() {
    [ "$TUI" -eq 1 ] && [ -n "$PROGRESS_ACK" ] && [ -n "$PROGRESS_KEY" ] || return 0
    [ -z "$SUDO" ] || sudo -n true 2>/dev/null || return 0
    ( umask 077 && printf '%s' "$INSTALL_LOG" > "$PROGRESS_ACK/log" ) 2>/dev/null  # unwritable: the progress screen just lacks the log path
    PROGRESS_STTY="$(stty -g </dev/tty 2>/dev/null)"  # no terminal: sane defaults at restore
    PROGRESS=1
    progress_plan
}
# Plan of the steps according to the choices (announced again after a question that may change them).
progress_plan() {
    local plan t
    plan=("System packages" "Python" "Node.js" "Core and tool host" "Frontend" "Database")
    [ "$WITH_BROWSER" -eq 1 ] && plan+=("Browser")
    case "$SANDBOX_MODE" in build|pull) plan+=("Sandbox image") ;; esac
    [ "$WITH_CADDY" -eq 1 ] && plan+=("Caddy (HTTPS)")
    plan+=("Configuration")
    [ "$AFTER" = none ] || plan+=("Startup")
    t="$(printf ' | %s' "${plan[@]}")"
    progress_marker "Steps: ${t:3}"
}
progress_start
progress_step "System packages"
install_prerequisites "${APT_WANTED_GROUPS[@]}"
# The repository goes back to the application account — EXCEPT the content of the
# sandboxes: each /work belongs to the user of the container (only
# the agent writes there); only user_sandboxes and each account folder, without
# recursion. A chown -R here made /work unwritable for the agent
# until its container restarted. Under units with one account per service: neither the sandboxes nor the folders the services write (state, backups), owner only changed.
chown_repo() {
    local owner="$APP_USER:" state=() places=("$ROOT")
    [ "$DATA_DIR" = "$ROOT" ] || places+=("$DATA_DIR"/{user_db,logs,user_skins,user_skills,backups})
    separate_units_installed && { owner="$APP_USER"; state=(-o -path "$DATA_DIR/user_db" -o -path "$DATA_DIR/logs" -o -path "$DATA_DIR/user_skins" -o -path "$DATA_DIR/user_skills"
                                                -o -path "$DATA_DIR/backups"); }
    find "${places[@]}" \( -path "$DATA_DIR/user_sandboxes" "${state[@]}" \) -prune -o -exec chown -h "$owner" {} +
    if [ -d "$DATA_DIR/user_sandboxes" ] && [ "${#state[@]}" -eq 0 ]; then
        chown "$APP_USER": "$DATA_DIR/user_sandboxes"
        find "$DATA_DIR/user_sandboxes" -mindepth 1 -maxdepth 1 -type d -exec chown "$APP_USER": {} +
    fi
}
# As root: the repository belongs to the application account (venv, Chromium,
# configuration files written under that account).
[ "$AS_ROOT" -eq 1 ] && chown_repo

# =============================================================================
#  2. Docker — the package comes from the apt prerequisites; here, its service and the group
# =============================================================================
# Docker group effective at the next login only: the image is built under sudo, --start goes through "sg docker".
configure_docker() {
    have docker || return 0
    if [ -d /run/systemd/system ] && ! $SUDO systemctl enable --now docker >/dev/null 2>&1; then
        note_warn "Docker service not started (systemctl status docker): sandbox unavailable until it runs."
    fi
    if docker_for_account && [ "$APP_USER" != root ] && ! id -nG "$APP_USER" | tr ' ' '\n' | grep -qx docker; then
        if $SUDO usermod -aG docker "$APP_USER"; then
            note_warn "$APP_USER added to the docker group: effective at the next login; until then, run: sg docker -c './elpis start' (the systemd services and --start do it automatically)."
        fi
    fi
}

# =============================================================================
#  3. Environnement Python
# =============================================================================
install_python() {
    if [ ! -x "$VENV/bin/python" ]; then
        info "Creating the venv…"
        if ! as_app "$PYBIN" -m venv "$VENV"; then
            local pyv pyp
            pyv="$("$PYBIN" -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null)"  # broken python: shown as ? below
            pyp="$(command -v "$PYBIN")"
            if [ "$AS_ROOT" -eq 1 ] && ! have runuser; then
                die "Failed to create the venv: runuser not found (util-linux package)."
            elif ! "$PYBIN" -c 'import ensurepip' >/dev/null 2>&1; then
                die "Failed to create the venv: ensurepip is missing from ${pyp:-$PYBIN} (Python ${pyv:-?}). On Debian/Ubuntu: apt install python${pyv:-3}-venv; or PYTHON_BIN=/usr/bin/python3 ./install.sh."
            else
                die "Failed to create the venv with ${pyp:-$PYBIN} (Python ${pyv:-?}): see the message above."
            fi
        fi
    fi
    local pip=(as_app "$VENV/bin/python" -m pip)
    local req="$ROOT/requirements.txt"
    if [ -n "$OFFLINE_DIR" ]; then
        [ -d "$OFFLINE_DIR/wheels" ] || die "$OFFLINE_DIR/wheels missing from the offline package."
        info "Python dependencies from $OFFLINE_DIR/wheels…"
        "${pip[@]}" install --no-index --find-links "$OFFLINE_DIR/wheels" -r "$req" \
            || die "pip failed (offline)."
    else
        "${pip[@]}" install --upgrade pip >/dev/null 2>&1 || true  # old pip is enough for the requirements
        info "Python dependencies ($(basename "$req"))…"
        "${pip[@]}" install -r "$req" || die "pip failed."
    fi
    ok "Python environment ready."
}

# Node.js, core and tool host bundles, under the application account (like the venv); online, a single official archive for the whole installation.
install_core() {
    local o=()
    [ -n "$OFFLINE_DIR" ] && o=(--offline "$OFFLINE_DIR")
    if [ -z "$OFFLINE_DIR" ] && [ -z "$ELPIS_NODE_CACHE" ]; then
        ELPIS_NODE_CACHE="$(as_app mktemp -d "$ROOT/.node-cache.XXXXXX")" || ELPIS_NODE_CACHE=""
    fi
    progress_step "Node.js"
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" node "${o[@]}" \
        || die "Node.js of the core not installed (see above)."
    progress_step "Core and tool host"
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" bundles "${o[@]}" \
        || die "Core or tool host not installed (see above)."
    progress_step "Frontend"
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" web "${o[@]}" \
        || die "Frontend not installed (see above)."
}

# =============================================================================
#  4. Database — prepared and TESTED before the long steps
# =============================================================================
# A failure is no longer a mere warning followed by a quiet fallback to
# SQLite: the installation stops (--yes) or asks what to do.
DB_CONFIGURE_ARGS=(); DB_ERR=""; DB_CHECK_MSG=""
# Password of the local database (user_db/.db_password, folder the services write): read or created by deploy/droits.py, no link followed and no chmod/chown by path, 48 hexadecimal digits only.
db_password() {
    mkdir -p "$DATA_DIR/user_db"
    python3 -I "$ROOT/deploy/droits.py" mdp-base "$DATA_DIR/user_db" .db_password "$APP_USER" --admis elpis-admin
}
as_user() {   # as_user ACCOUNT COMMAND... (root: runuser; otherwise sudo -u)
    local u="$1"; shift
    if [ "$(id -u)" -eq 0 ]; then runuser -u "$u" -- "$@"; else $SUDO -u "$u" "$@"; fi
}
provision_postgres() {
    have psql || { DB_ERR="PostgreSQL missing ($(prerequisite_command postgresql))"; return 1; }
    info "PostgreSQL: service, role and database 'elpis'…"
    $SUDO systemctl enable --now postgresql >/dev/null 2>&1 || { DB_ERR="the postgresql service does not start"; return 1; }
    local pw
    pw="$(db_password)" && [ "${#pw}" -eq 48 ] && [[ "$pw" != *[!0-9a-f]* ]] \
        || { DB_ERR="password of user_db/.db_password refused (see above)"; return 1; }
    # Password through standard input (never on the command line), as a psql variable (:'pw', quoted by psql), never in the SQL text.
    ( cd / && as_user postgres psql -v ON_ERROR_STOP=1 -q -d postgres ) <<SQL || { DB_ERR="role or database creation refused by PostgreSQL"; return 1; }
\set pw $pw
SELECT 'CREATE ROLE elpis LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'elpis')\gexec
ALTER ROLE elpis LOGIN PASSWORD :'pw';
SELECT 'CREATE DATABASE elpis OWNER elpis ENCODING ''UTF8'' TEMPLATE template0'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'elpis')\gexec
SQL
    # unaccent: accent-insensitive history search.
    ( cd / && as_user postgres psql -q -d elpis -c "CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public" ) \
        || note_warn "unaccent extension not created: accent-sensitive search."
    DB_CONFIGURE_ARGS=(--db postgres --db-host 127.0.0.1 --db-port 5432 --db-name elpis --db-user elpis)
    ok "PostgreSQL ready (database elpis, user elpis)."
}
db_should_check() {
    case "$DB_MODE" in sqlite|keep|"") return 1 ;; esac
    [ "$TUI" -eq 1 ] && return 0
    [ "$DB_MODE" = postgres-local ] && return 0
    # Existing server without the wizard: testable only if its settings
    # are given after "--" (otherwise configure asks for them later).
    printf '%s\n' "${CONFIGURE_ARGS[@]}" | grep -qx -- "--db-host"
}
db_check() {
    local out rc
    # Through ./elpis configure: as root with units with one account per service, under the console account (neither the core nor configure.py as root).
    if [ "$TUI" -eq 1 ]; then
        out="$(bash "$ROOT/elpis" configure --answers "$ANSWERS" --check-db 2>&1)"
    else
        out="$(bash "$ROOT/elpis" configure --yes "${DB_CONFIGURE_ARGS[@]}" \
               "${CONFIGURE_ARGS[@]}" --check-db 2>&1)"
    fi
    rc=$?
    DB_CHECK_MSG="$(printf '%s\n' "$out" | tail -n 1)"
    return "$rc"
}
db_failure() {   # returns 0 to retry (settings possibly changed)
    local msg="$1" choice
    warn "Database: $msg"
    if [ "$INTERACTIVE" -eq 0 ]; then
        die "Database unusable: $msg. Nothing is configured on an unreachable database: fix it then rerun, or choose --db sqlite."
    fi
    if [ "$TUI" -eq 1 ]; then
        choice="$(python3 "$ROOT/deploy/wizard.py" ask --title "Elpis database" \
            --question "Database unusable: $(_clean "$msg"; printf '%s' "$MSG")" \
            "retry:Retry:after fixing the server side" \
            "edit:Edit settings:back to the Database page" \
            "sqlite:Switch to SQLite:local file, nothing to prepare" \
            "abort:Abort the installation")" || choice=abort
    else
        choice="$(ask_choice "Database unusable: $msg" retry \
            "retry:retry" "sqlite:switch to SQLite" "abort:abort the installation")"
    fi
    case "$choice" in
        retry)  return 0 ;;
        edit)   run_wizard --in "$ANSWERS" --start database --banner "Database: $msg" \
                    || die "Installation aborted."
                load_answers
                return 0 ;;
        sqlite) DB_MODE=sqlite; DB_CONFIGURE_ARGS=(--db sqlite)
                [ "$TUI" -eq 1 ] && python3 "$ROOT/deploy/wizard.py" set "$ANSWERS" db_mode=sqlite
                return 0 ;;
        *)      die "Installation aborted (database)." ;;
    esac
}
setup_database() {
    while :; do
        DB_ERR=""
        case "$DB_MODE" in
            postgres-local) provision_postgres || true ;;  # failure is kept in DB_ERR and reported after the case
            sqlite)         DB_CONFIGURE_ARGS=(--db sqlite) ;;
            external)       [ "$TUI" -eq 1 ] || DB_CONFIGURE_ARGS=(--db external) ;;
        esac
        if [ -z "$DB_ERR" ] && db_should_check; then
            info "Database: connection test…"
            if db_check; then ok "Database: $DB_CHECK_MSG"; else DB_ERR="$DB_CHECK_MSG"; fi
        fi
        [ -z "$DB_ERR" ] && return 0
        progress_pause
        db_failure "$DB_ERR"
        progress_resume
    done
}

# =============================================================================
#  5 and 6. Browser, sandbox, options
# =============================================================================
# Browser mounted in the sandboxes (its libraries are in the image): offline from the package, online with the npm of the official archive, for the duration of the installation.
install_browser() {
    local o=()
    [ -x "$ROOT/node/bin/node" ] || { note_warn "Node.js of the core missing (node/): browser service not installed."; return 0; }
    if [ -n "$OFFLINE_DIR" ]; then
        [ -d "$OFFLINE_DIR/browser" ] || { note_warn "$OFFLINE_DIR/browser missing: browser not installed."; return 0; }
        o=(--offline "$OFFLINE_DIR")
    fi
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" browser-modules "${o[@]}" \
        || { note_warn "Browser modules not installed (see above): browser unavailable."; return 0; }
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" browser "${o[@]}" \
        || { note_warn "Browser service bundle not installed: browser unavailable."; return 0; }
    if as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" browser-shell "${o[@]}"; then ok "Browser service ready."; else note_warn "Chromium installation incomplete (see above)."; fi
}

# old_docker DOCKER… : Docker older than 26 isolates the sandboxes from each other less (Debian 12): accepted, reported.
old_docker() {
    local v; v="$("$@" version --format '{{.Server.Version}}' 2>/dev/null)"  # unreachable: no version, nothing to report
    case "${v%%.*}" in ''|*[!0-9]*) ;; *) [ "${v%%.*}" -ge 26 ] || note_warn "Docker $v: sandboxes less isolated from each other than with Docker 26 or later (Debian 13, Ubuntu 24.04)." ;; esac
}

install_sandbox_image() {
    local sb="$ROOT/deploy/docker/sandbox" image archive
    have docker || { note_warn "Docker missing: no sandbox image (terminal and code execution unavailable)."; return 0; }
    image="$("$sb/build_offline.sh" --print-image)"
    local dk=(docker)
    docker info >/dev/null 2>&1 || dk=($SUDO docker)
    old_docker "${dk[@]}"
    if "${dk[@]}" image inspect "$image" >/dev/null 2>&1; then
        ok "Sandbox image $image already present."
        return 0
    fi
    if [ -n "$OFFLINE_DIR" ]; then
        # The archive of THE expected version (not the most recent in the folder:
        # an old version would be loaded there under the wrong name).
        archive="$OFFLINE_DIR/sandbox/elpis-sandbox-${image##*:}.tar.gz"
        [ -f "$archive" ] || { note_warn "Archive $(basename "$archive") missing from $OFFLINE_DIR/sandbox."; return 0; }
        info "Loading the sandbox image ($archive)…"
        if [ "${dk[0]}" = "docker" ]; then "$sb/load_image.sh" "$archive"; else $SUDO "$sb/load_image.sh" "$archive"; fi \
            || note_warn "Loading the sandbox image failed."
    elif [ "$SANDBOX_MODE" = pull ]; then
        [ -n "$PULL_REF" ] || die "--pull: specify the image (--pull REGISTRY/IMAGE:TAG or ELPIS_SANDBOX_PULL_REF)."
        # Explicit tag of ANOTHER version (e.g. a variable left on the old
        # one): do not rename it to the expected version.
        local last_part="${PULL_REF##*/}"
        case "$last_part" in
            *@*) ;;                                      # digest: no tag to compare
            *:*) [ "${last_part##*:}" = "${image##*:}" ] \
                     || { note_warn "--pull $PULL_REF: different version from the expected ${image##*:}, image not tagged."; return 0; } ;;
        esac
        info "Downloading the sandbox image ($PULL_REF)…"
        "${dk[@]}" pull "$PULL_REF" && "${dk[@]}" tag "$PULL_REF" "$image" \
            || note_warn "docker pull failed."
    else
        info "Building the sandbox image $image (10 to 20 min)…"
        if [ "${dk[0]}" = "docker" ]; then "$sb/build_offline.sh"; else $SUDO "$sb/build_offline.sh"; fi \
            || note_warn "Sandbox image build failed (rerun deploy/docker/sandbox/build_offline.sh)."
    fi
}

install_caddy() {
    # Package installed with the apt prerequisites (https group): install_caddy.sh only does the configuration here.
    have caddy || { [ "${#CADDY_ARGS[@]}" -eq 0 ] || die "Caddy missing: the requested certificate cannot be installed."; note_warn "Caddy missing: $(prerequisite_command caddy), then rerun ./install.sh."; return 0; }
    info "Caddy HTTPS front end…"
    if [ "${#CADDY_ARGS[@]}" -gt 0 ]; then
        $SUDO "$ROOT/deploy/caddy/install_caddy.sh" "${CADDY_ARGS[@]}" || die "Caddy certificate refused or installation incomplete (see above)."
    else
        $SUDO "$ROOT/deploy/caddy/install_caddy.sh" || note_warn "Caddy installation incomplete."
    fi
}

# =============================================================================
# Without a sandbox, neither docker service nor docker group (root equivalent): nothing to configure.
[ "$DO_SYSTEM" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && [ "$SANDBOX_MODE" != none ] && configure_docker
progress_step "Python"
install_python
install_core
progress_step "Database"
setup_database
[ "$WITH_BROWSER" -eq 1 ] && { progress_step "Browser"; install_browser; }
case "$SANDBOX_MODE" in
    build|pull) progress_step "Sandbox image"; install_sandbox_image ;;
esac
[ "$WITH_CADDY" -eq 1 ] && { progress_step "Caddy (HTTPS)"; install_caddy; }
# Under units with one account per service, these folders belong to the services (sudo ./elpis service install sets them): nothing is created or changed here.
if ! separate_units_installed; then
    mkdir -p "$DATA_DIR/user_db/logs" "$DATA_DIR/logs"
    # The root isolates the sandboxes from the other accounts of the host; moved (APP_SANDBOX_DIR), nothing is created again in the old place.
    env_sets APP_SANDBOX_DIR || { mkdir -p "$DATA_DIR/user_sandboxes" && chmod 700 "$DATA_DIR/user_sandboxes"; }
fi
chmod +x "$ROOT/elpis" || warn "chmod +x ./elpis refused: run 'bash elpis'."

# =============================================================================
#  7. Configuration and start
# =============================================================================
progress_step "Configuration"
if [ "$DO_CONFIGURE" = 1 ]; then
    echo
    if [ "$TUI" -eq 1 ]; then
        info "Configuration (wizard answers)…"
        # Administrator password neither typed nor generated by the wizard (reinstall): configure may create one and write it on /dev/tty; the rest as text, without a screen that would erase it.
        [ "${ADMIN_PASSWORD_KNOWN:-0}" = 1 ] || progress_text
        "$ROOT/elpis" configure --answers "$ANSWERS" || note_warn "Configuration incomplete: rerun ./elpis configure."
    else
        info "Configuration (./elpis configure$([ "$INTERACTIVE" -eq 1 ] && echo ": questions and answers on screen only, not in the log"))…"
        # install.sh base choices first: the options after "--" take precedence.
        cfg_args=("${DB_CONFIGURE_ARGS[@]}" "${CONFIGURE_ARGS[@]}")
        # Absent components: no HTTPS to offer without Caddy.
        if [ "$WITH_CADDY" -eq 0 ] && ! have caddy; then cfg_args=(--https off "${cfg_args[@]}"); fi
        [ "$INTERACTIVE" -eq 0 ] && cfg_args+=(--yes)
        if [ "$INTERACTIVE" -eq 1 ]; then
            "$ROOT/elpis" configure "${cfg_args[@]}" </dev/tty >/dev/tty 2>&1 || note_warn "Configuration incomplete: rerun ./elpis configure."
        else
            "$ROOT/elpis" configure "${cfg_args[@]}" || note_warn "Configuration incomplete: rerun ./elpis configure."
        fi
    fi
elif [ -f "$ROOT/mcp.json" ]; then
    # Configuration kept: mcp.json still follows the version (relay, tool families), and the folder paths move to .env, like ./elpis start.
    as_app "$VENV/bin/python" "$ROOT/deploy/configure.py" --migrer-mcp || note_warn "mcp.json or paths of config.json not migrated: ./elpis configure."
fi
# As root: everything the system steps created goes back to the application
# account (SQLite database, tokens, config, logs), /work excluded.
[ "$AS_ROOT" -eq 1 ] && chown_repo
# Operator passed to audit setup and service install: ELPIS_USER if given, otherwise the account of the units of an earlier version, otherwise that of the installation.
OPERATOR="${ELPIS_USER:-${UNIT_ACCOUNT:-$APP_USER}}"
if [ -z "${ELPIS_USER:-}" ] && [ -n "$UNIT_ACCOUNT" ] && [ "$UNIT_ACCOUNT" != "$APP_USER" ]; then
    info "Services of an earlier version under \"$UNIT_ACCOUNT\": account kept (ELPIS_USER=name to change it)."
fi
# Security log outside the repository: folders, rsyslog read group and signing key (administrator rights); service install sets it up itself.
if [ "$AFTER" = service ] && config_present; then
    :
elif [ "$ADMIN_OK" -eq 1 ]; then
    $SUDO env ELPIS_USER="$OPERATOR" "$ROOT/elpis" audit setup \
        || note_warn "Security log not installed (sudo ./elpis audit setup)."
else
    note_warn "Security log: administrator rights required (sudo ./elpis audit setup)."
fi

[ "$AFTER" = none ] || progress_step "Startup"
if config_present; then
    case "$AFTER" in
        service)
            info "systemd services…"
            if [ "$ADMIN_OK" -eq 1 ]; then
                $SUDO env ELPIS_USER="$OPERATOR" "$ROOT/elpis" service install \
                    || note_warn "Service installation failed (sudo ./elpis service install)."
            else
                note_warn "systemd services: administrator rights required (sudo ./elpis service install)."
            fi
            ;;
        start)
            # Groups just added (docker, security log key): "sg" applies them without logging in again, the primary group last; as root, runuser takes them.
            missing=""
            [ "$AS_ROOT" -eq 1 ] || missing="$(missing_groups)"
            if [ -n "$missing" ] && have sg; then
                cmd="sg $(quote_sh "$(id -gn)") -c $(quote_sh "$(quote_sh "$ROOT/elpis") start")"
                for g in $missing; do cmd="sg $(quote_sh "$g") -c $(quote_sh "$cmd")"; done
                sh -c "$cmd" || note_warn "Start incomplete (./elpis status)."
            else
                as_app "$ROOT/elpis" start || note_warn "Start incomplete (./elpis status)."
            fi
            ;;
    esac
else
    [ "$AFTER" != none ] && note_warn "config.json missing: run ./elpis configure before starting."
fi

progress_summary
echo
if [ "${#WARNINGS[@]}" -gt 0 ]; then
    warn "Installation finished with ${#WARNINGS[@]} warning(s):"
    for w in "${WARNINGS[@]}"; do warn "  - $w"; done
else
    ok "Installation finished."
fi
host="$(hostname -I 2>/dev/null | awk '{print $1}')"; host="${host:-localhost}"  # no address: localhost
# Access address according to config.json: HTTPS (Caddy); otherwise security.listen
# (same rule as apps/core/src/ecoute.ts: local listening → 127.0.0.1).
# unreadable config: loopback is the safe answer
access_mode="$(conf_json 'sec = conf().get("security") or {}
listen = sec.get("listen")
print("https" if (sec.get("https") or {}).get("enabled") else "0.0.0.0"
      if listen is None or str(listen).strip().lower() == "lan" else "127.0.0.1")' 2>/dev/null || echo "127.0.0.1")"
case "$access_mode" in
    https)     access="https://$host/   (admin: https://$host:8443/admin)" ;;
    0.0.0.0)   access="http://$host:8001/   (admin: http://$host:8002/admin)" ;;
    *)         access="http://127.0.0.1:8001/   (admin: http://127.0.0.1:8002/admin)
                  from this server only (network: ./elpis configure --listen lan)" ;;
esac
cat <<EOF

  Folder:        $ROOT$([ "$MOVED" -eq 1 ] && echo "   (repository moved here: cd $ROOT)")$([ "$DATA_DIR" = "$ROOT" ] || printf '\n  Data:          %s' "$DATA_DIR")
  Access:        $access
  Configuration: ./elpis configure        Diagnostics: ./elpis doctor
  Start:         ./elpis start | stop | status | logs
  At boot:       sudo ./elpis service install
  Log:           ${INSTALL_LOG:-none (refused, see above)}

EOF
# vLLM or SGLang: recommended launch flags, the same as ./elpis doctor.
advice="$(bash "$ROOT/elpis" configure --conseils-moteur 2>/dev/null)"  # no advice: nothing printed
[ -n "$advice" ] && printf '%s\n\n' "$advice" | sed 's/^/  /'
# Progress screen rendered (steps and summary left on the terminal) before what is written on /dev/tty.
progress_end
# Generated administrator password: on screen only, never in the log.
if [ "$TUI" -eq 1 ] && [ -n "$ANSWERS" ] && [ -f "$ANSWERS" ]; then
    python3 "$ROOT/deploy/wizard.py" final-note "$ANSWERS" > /dev/tty 2>/dev/null || true  # closing note is cosmetic; no terminal is fine
fi
