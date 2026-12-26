#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# deploy/offline/upgrade.sh — upgrades an installation (0.3.0 or later) without network: puts in place the code of the offline package that contains it, then runs its ./elpis upgrade --offline.
#
#   bash upgrade.sh --dir FOLDER [--check] [--yes] [--no-backup]
#
#   --dir FOLDER    folder of Elpis (default: /opt/elpis)
#   --check         checks only
#   --yes           without questions
#   --no-backup     without the full backup first
#
# Run it from the account that owns the folder (sudo is asked for if needed), or as root. Once a failure is fixed, the same command resumes.
set -euo pipefail

PACKAGE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
DIR=/opt/elpis; CHECK=0; BACKUP=1; args=()
UNIT="${ELPIS_PREFIXE_SYSTEME:-}/etc/systemd/system/elpis-main.service"

info() { printf '\033[1;34m[upgrade]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[  ok   ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[ warn  ]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[ error ]\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
    case "$1" in
        --dir) DIR="${2:?--dir expects a folder}"; shift ;;
        --check) CHECK=1 ;;
        --yes) args+=(--yes) ;;
        --no-backup) BACKUP=0 ;;
        -h|--help) sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) die "Unknown option: $1 (--help)" ;;
    esac
    shift
done

version_of() { sed -n 's/^  "version": "\([^"]*\)".*/\1/p' | head -1; }
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }
as_owner() { if [ "$(id -u)" -eq 0 ]; then runuser -u "$owner" -- env "HOME=$(getent passwd "$owner" | cut -d: -f6)" "$@"; else "$@"; fi; }
repo() { as_owner git -C "$DIR" "$@"; }

# ── Checks: everything that can stop the upgrade is looked at before anything changes ──
DIR="$(cd "$DIR" 2>/dev/null && pwd -P)" || die "Elpis folder not found (--dir FOLDER)."
[ -f "$DIR/elpis" ] && [ -f "$DIR/package.json" ] || die "$DIR is not an Elpis installation (elpis, package.json)."
owner="$(stat -c %U -- "$DIR")"
[ "$(id -u)" -eq 0 ] || [ "$owner" = "$(id -un)" ] || die "$DIR belongs to $owner: run the upgrade from that account, or as root."
as_owner test -r "$PACKAGE/MANIFEST.txt" || die "MANIFEST.txt missing, or unreadable for $owner: run this script from the extracted offline package, in a folder that account can read."
info "Contents of the package (SHA-256 checksums)…"
cd "$PACKAGE"
listed="$(sed -n '/^[0-9a-f]\{64\}  /p' MANIFEST.txt)"
sha256sum -c --quiet - <<< "$listed" || die "Damaged or incomplete package: copy it again."
extra="$(find . ! -type d ! -path ./MANIFEST.txt ! -path ./MANIFEST.txt.asc | grep -vxF -f <(cut -c67- <<< "$listed") || true)"  # nothing else: grep finds no line
[ -z "$extra" ] || die "Files missing from MANIFEST.txt, to remove from the package:"$'\n'"$extra"
from="$(version_of < "$DIR/package.json")"
to="$(tar -xzOf code/elpis.tar.gz package.json | version_of)"
[ "$(printf '%s\n' 0.3.0 "$from" | sort -V | head -1)" = 0.3.0 ] || die "Installed version: ${from:-unknown}. This package upgrades from 0.3.0 or later."
[ "$(printf '%s\n' "$from" "$to" | sort -V | tail -1)" = "$to" ] || die "Installed version: $from, newer than the one of the package ($to)."
[[ "$(head -1 MANIFEST.txt)" == *"($(uname -m))" ]] || die "Package for another architecture than this machine ($(uname -m))."
python_here="$(as_owner "$DIR/venv/bin/python" -V 2>&1)" || die "venv/ unusable in $DIR."
python_there="$(sed -n 's/^python *: //p' MANIFEST.txt)"
[ "${python_here%.*}" = "${python_there%.*}" ] || die "$python_here here, $python_there in the package: make the package again on a machine with the same Python version."
before="$from"
if [ -e "$DIR/.git" ]; then
    repo diff --quiet HEAD -- || die "Local changes in $DIR (git status): discard or commit them first."
    repo fetch -q "$PACKAGE/code/elpis.bundle" HEAD || die "Git history of $DIR unreadable (see above)."
    target="$(repo rev-parse FETCH_HEAD)"
    repo merge-base --is-ancestor HEAD "$target" || die "The code of $DIR has commits that version $to does not have: upgrading would lose them."
    repo read-tree -n -u -m HEAD "$target" || die "Files added in $DIR where version $to has its own (see above): move them."
    before="$(repo rev-parse --short HEAD)"
fi
ok "Elpis $from → $to in $DIR: checks passed."
[ "$CHECK" -eq 0 ] || exit 0

# ── Backup, by the version in place ──
cd "$DIR"
[ ! -f "$UNIT" ] || as_root true || die "Administrator rights required for the services (sudo missing or refused): run this command as root (su -)."
if [ "$BACKUP" -eq 1 ]; then
    info "Full backup…"
    rc=0
    # One account per service: only root reads every key.
    if grep -qs '^User=elpis-main$' "$UNIT"; then as_root ./elpis backup full || rc=$?; else as_owner ./elpis backup full || rc=$?; fi
    # 3: backup made, some files could not be read.
    case "$rc" in 0) ;; 3) warn "Incomplete backup (see above): the upgrade continues." ;; *) die "Backup failed: nothing was changed (--no-backup to override)." ;; esac
fi

# ── Code, readable by the accounts of the services, then the upgrade by its own script ──
info "Code $from → $to…"
umask_before="$(umask)"; umask 022
if [ -e .git ]; then
    repo merge -q --ff-only "$target"
else
    # No history to compare with, nor to go back to: the files about to be replaced are kept.
    kept="code-$from-$(date +%Y%m%d-%H%M%S).tar.gz"
    tar -tzf "$PACKAGE/code/elpis.tar.gz" | as_owner tar -czf "$kept" --ignore-failed-read --warning=no-failed-read --no-recursion -T - \
        || die "Code in place not kept (disk full?): nothing was changed."
    as_owner tar -xzf "$PACKAGE/code/elpis.tar.gz"
    info "Previous code kept in $DIR/$kept."
fi
umask "$umask_before"
ELPIS_UPGRADE_FROM="$before" exec ./elpis upgrade --offline "$PACKAGE" "${args[@]}"
