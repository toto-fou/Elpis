#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# deploy/offline/upgrade.sh — met à jour une installation (0.3.0 ou plus récente) sans réseau : pose le code du paquet hors ligne qui le contient, puis lance son ./elpis upgrade --offline.
#
#   bash upgrade.sh --dir DOSSIER [--check] [--yes] [--no-backup]
#
#   --dir DOSSIER   dossier d'Elpis (défaut : /opt/elpis)
#   --check         contrôles seulement
#   --yes           sans question
#   --no-backup     sans sauvegarde complète préalable
#
# À lancer sous le compte propriétaire du dossier (sudo est demandé s'il le faut), ou en root. Après un échec corrigé, la même commande reprend.
set -euo pipefail

PACKAGE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
DIR=/opt/elpis; CHECK=0; BACKUP=1; args=()
UNIT="${ELPIS_PREFIXE_SYSTEME:-}/etc/systemd/system/elpis-main.service"

info() { printf '\033[1;34m[upgrade]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[  ok   ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[ warn  ]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[erreur ]\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
    case "$1" in
        --dir) DIR="${2:?--dir attend un dossier}"; shift ;;
        --check) CHECK=1 ;;
        --yes) args+=(--yes) ;;
        --no-backup) BACKUP=0 ;;
        -h|--help) sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) die "Option inconnue : $1 (--help)" ;;
    esac
    shift
done

version_of() { sed -n 's/^  "version": "\([^"]*\)".*/\1/p' | head -1; }
as_root() { if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi; }
as_owner() { if [ "$(id -u)" -eq 0 ]; then runuser -u "$owner" -- env "HOME=$(getent passwd "$owner" | cut -d: -f6)" "$@"; else "$@"; fi; }
repo() { as_owner git -C "$DIR" "$@"; }

# ── Checks: everything that can stop the upgrade is looked at before anything changes ──
DIR="$(cd "$DIR" 2>/dev/null && pwd -P)" || die "Dossier d'Elpis introuvable (--dir DOSSIER)."
[ -f "$DIR/elpis" ] && [ -f "$DIR/package.json" ] || die "$DIR n'est pas une installation d'Elpis (elpis, package.json)."
owner="$(stat -c %U -- "$DIR")"
[ "$(id -u)" -eq 0 ] || [ "$owner" = "$(id -un)" ] || die "$DIR appartient à $owner : lancez la mise à jour depuis ce compte, ou en root."
as_owner test -r "$PACKAGE/MANIFEST.txt" || die "MANIFEST.txt absent, ou illisible pour $owner : lancez ce script depuis le paquet hors ligne déplié, dans un dossier que ce compte peut lire."
info "Contenu du paquet (sommes SHA-256)…"
cd "$PACKAGE"
listed="$(sed -n '/^[0-9a-f]\{64\}  /p' MANIFEST.txt)"
sha256sum -c --quiet - <<< "$listed" || die "Paquet abîmé ou incomplet : recopiez-le."
extra="$(find . ! -type d ! -path ./MANIFEST.txt ! -path ./MANIFEST.txt.asc | grep -vxF -f <(cut -c67- <<< "$listed") || true)"  # nothing else: grep finds no line
[ -z "$extra" ] || die "Fichiers absents de MANIFEST.txt, à retirer du paquet :"$'\n'"$extra"
from="$(version_of < "$DIR/package.json")"
to="$(tar -xzOf code/elpis.tar.gz package.json | version_of)"
[ "$(printf '%s\n' 0.3.0 "$from" | sort -V | head -1)" = 0.3.0 ] || die "Version installée : ${from:-inconnue}. Ce paquet part de la 0.3.0 ou d'une version plus récente."
[ "$(printf '%s\n' "$from" "$to" | sort -V | tail -1)" = "$to" ] || die "Version installée : $from, plus récente que celle du paquet ($to)."
[[ "$(head -1 MANIFEST.txt)" == *"($(uname -m))" ]] || die "Paquet d'une autre architecture que cette machine ($(uname -m))."
python_here="$(as_owner "$DIR/venv/bin/python" -V 2>&1)" || die "venv/ inutilisable dans $DIR."
python_there="$(sed -n 's/^python *: //p' MANIFEST.txt)"
[ "${python_here%.*}" = "${python_there%.*}" ] || die "$python_here ici, $python_there dans le paquet : refaites le paquet sur une machine de même version de Python."
before="$from"
if [ -e "$DIR/.git" ]; then
    repo diff --quiet HEAD -- || die "Modifications locales dans $DIR (git status) : annulez-les ou enregistrez-les d'abord."
    repo fetch -q "$PACKAGE/code/elpis.bundle" HEAD || die "Historique git de $DIR illisible (voir ci-dessus)."
    target="$(repo rev-parse FETCH_HEAD)"
    repo merge-base --is-ancestor HEAD "$target" || die "Le code de $DIR contient des commits absents de la version $to : mise à jour impossible sans les perdre."
    repo read-tree -n -u -m HEAD "$target" || die "Fichiers ajoutés dans $DIR à la place de ceux de la version $to (voir ci-dessus) : déplacez-les."
    before="$(repo rev-parse --short HEAD)"
fi
ok "Elpis $from → $to dans $DIR : contrôles passés."
[ "$CHECK" -eq 0 ] || exit 0

# ── Backup, by the version in place ──
cd "$DIR"
[ ! -f "$UNIT" ] || as_root true || die "Droits administrateur nécessaires pour les services (sudo absent ou refusé) : lancez cette commande en root (su -)."
if [ "$BACKUP" -eq 1 ]; then
    info "Sauvegarde complète…"
    rc=0
    # One account per service: only root reads every key.
    if grep -qs '^User=elpis-main$' "$UNIT"; then as_root ./elpis backup full || rc=$?; else as_owner ./elpis backup full || rc=$?; fi
    # 3: backup made, some files could not be read.
    case "$rc" in 0) ;; 3) warn "Sauvegarde incomplète (voir ci-dessus) : la mise à jour continue." ;; *) die "Sauvegarde échouée : rien n'a été modifié (--no-backup pour passer outre)." ;; esac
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
        || die "Code en place non gardé (disque plein ?) : rien n'a été modifié."
    as_owner tar -xzf "$PACKAGE/code/elpis.tar.gz"
    info "Code d'avant gardé dans $DIR/$kept."
fi
umask "$umask_before"
ELPIS_UPGRADE_FROM="$before" exec ./elpis upgrade --offline "$PACKAGE" "${args[@]}"
