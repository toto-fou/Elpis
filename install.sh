#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# =============================================================================
#  install.sh — installe et configure Elpis, en une commande
# =============================================================================
#
#  Cible : Debian 12/13 ou Ubuntu 24.04. À lancer depuis le compte qui fera
#  tourner l'application (sudo est demandé dès le départ, une seule fois), ou
#  par « sudo ./install.sh » : les étapes système tournent alors en root et
#  l'application sous le compte qui a lancé sudo — jamais en root.
#  Idempotent : relancer le script ne refait que ce qui manque.
#
#  Sans option, un ASSISTANT par pages pose toutes les questions d'abord
#  (composants, base de données, LLM, accès, voix, administrateur),
#  affiche un résumé, puis installe et configure sans autre question. Une
#  réponse désactive les saisies qu'elle rend inutiles (sans Caddy, pas de
#  HTTPS ; base locale, rien à saisir ; sans droits admin, rien qui en
#  demande). Clavier : ↑↓ Espace Entrée, Tab pour changer de page.
#  Première installation : le mode d'abord, où que soit le dépôt. Standard :
#  Elpis démarre avec la machine (services systemd, un compte par service),
#  dépôt déplacé dans /opt/elpis si ces comptes ne l'atteignent pas ; essai :
#  ./elpis start dans ce dossier, à la demande.
#
#  Étapes :
#    1. prérequis système : les paquets apt de deploy/prerequis-apt.txt,
#       installés par apt-get : le socle (Python, git, curl…) juste après
#       sudo, avant l'assistant ; les groupes des composants choisis après
#       le résumé. Sans droits administrateur, avec --no-apt ou si apt
#       échoue : liste, commande apt à lancer, puis arrêt
#    2. environnement Python (venv/) : requirements*.txt
#    2 bis. core : Node.js 24 dans node/ (l'archive officielle sans npm,
#       npx ni corepack ; sommes et empreinte figées dans deploy/node/node.env)
#       et bundle apps/core/dist (paquet hors ligne, sinon npm ci + npm run
#       build avec le npm de l'archive, gardé le temps de la construction)
#    2 ter. hôte d'outils : bundle apps/toolhost/dist (même source ; depuis
#       les sources, npm ci compile node-pty : build-essential et python3)
#    3. base de données : préparée (serveur local) et TESTÉE avant la suite
#    4. service navigateur : npm ci, bundle services/browser/dist (paquet hors
#       ligne, sinon construit ici) + headless shell de Chromium et ffmpeg
#       (Playwright), montés dans la sandbox de chaque compte (seul endroit
#       où le navigateur tourne)
#    5. image sandbox Docker : docker build (ou --pull / --offline)
#    6. facultatif : configuration de Caddy (HTTPS ; son paquet vient de
#       l'étape 1) ; LibreOffice et bubblewrap vérifiés
#    7. configuration (réponses de l'assistant), puis service ou démarrage
#
#  Usage :
#    ./install.sh                     assistant (terminal interactif)
#    ./install.sh --plain             questions en lignes, sans assistant
#    ./install.sh --yes               sans question : réponses par défaut
#                                     (+ options ci-dessous), configure --yes,
#                                     pas de démarrage sauf --start/--service/--standard
#    ./install.sh --dry-run           affiche dans l'ordre ce qui serait fait
#                                     (paquets apt compris), sans question, sans
#                                     sudo et sans rien écrire ; code 0 si
#                                     l'installation pourrait aller au bout
#
#  Composants (pré-remplissent l'assistant, ou répondent sans lui) :
#    --with-office | --no-office      LibreOffice (aperçus Word/Excel/PowerPoint)
#    --with-caddy  | --no-caddy       frontal HTTPS Caddy
#    --caddy-cert FILE --caddy-key FILE
#                                     certificat de votre PKI (fullchain) pour le frontal
#                                     Caddy, au lieu de la CA locale (relancer = renouveler)
#    --data-dir DOSSIER               dossier des données (base, sandboxes,
#                                     sauvegardes), hors du code ; à la première
#                                     installation ; en services : /var/lib/elpis
#                                     par défaut
#    --with-agpl   | --no-agpl        acceptées sans effet (anciens scripts)
#    --with-browser | --no-browser    service navigateur (Chromium, dans la sandbox)
#    --db sqlite|postgres-local|external
#                                     base de données : fichier SQLite (défaut),
#                                     PostgreSQL préparé SUR CETTE MACHINE
#                                     (paquet postgresql installé par apt), ou
#                                     serveur PostgreSQL existant
#    --sandbox build|pull|none        image sandbox : construite (défaut),
#                                     tirée d'un registre, ou aucune
#    --pull [IMAGE]                   = --sandbox pull (ELPIS_SANDBOX_PULL_REF)
#    --no-sandbox                     = --sandbox none
#    --offline DIR                    sans réseau, depuis le paquet produit par
#                                     make_release.sh
#    --no-apt                         paquets apt vérifiés sans être installés :
#                                     s'il en manque, commande apt puis arrêt
#    --skip-system                    paquets apt ni vérifiés ni installés
#                                     (autre système : deploy/prerequis-apt.txt)
#
#  Après l'installation :
#    --configure | --no-configure     configurer (défaut : oui)
#    --standard                       installation standard : services systemd, un compte
#                                     par service, dépôt déplacé dans /opt/elpis s'il le faut
#    --service                        installer les services systemd
#    --start                          démarrer tout de suite (./elpis start)
#    --no-start                       ni l'un ni l'autre
#    Les options de configure passent après « -- » :
#      ./install.sh --yes --service -- --llm-url http://gpu:8080 --admin-user admin
#      ./install.sh --yes --db external -- --db postgres --db-host db.lan
#      ./install.sh --yes -- --listen lan   (HTTP ouvert au réseau ; défaut :
#                                          127.0.0.1, ce serveur seulement)
#      ./install.sh --yes -- --engine vllm --llm-url http://gpu:8000
#                                         (llamacpp, vllm, sglang ou generic)
#      (secrets par l'environnement : ELPIS_CFG_ADMIN_PASSWORD,
#       ELPIS_CFG_DB_PASSWORD, ELPIS_CFG_LLM_API_KEY)
#
#  Journal complet : sous root, /var/log/elpis-install.log ; sinon
#  logs/install.log si les données sont dans le code, ou .install.log à la
#  racine (instance neuve, un compte par service, données à part)
#  (les écrans de l'assistant n'y passent pas, les mots de passe non plus).
# =============================================================================
set -uo pipefail
# « su » sans « - » garde le PATH de l'utilisateur, sans /usr/sbin ni /sbin :
# runuser, usermod… y seraient introuvables en root.
for d in /usr/local/sbin /usr/sbin /sbin; do
    case ":$PATH:" in *":$d:"*) ;; *) PATH="$PATH:$d" ;; esac
done
export PATH

ROOT="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
APPEL="$(pwd -P)"
# Relance de l'installation standard : dossier d'appel du premier passage (chemins relatifs des options), suivi dans le dépôt déplacé.
[ -z "${ELPIS_INSTALL_RELANCE+x}" ] || APPEL="${ELPIS_APPEL_HERITE:-$PWD}"
cd "$ROOT"
VENV="$ROOT/venv"
PYBIN="${PYTHON_BIN:-python3}"

# shellcheck source=deploy/node/node.env
. "$ROOT/deploy/node/node.env"
# shellcheck source=deploy/prerequis-apt.sh
. "$ROOT/deploy/prerequis-apt.sh"

# ── Options ──────────────────────────────────────────────────────────────────
# Vide = pas encore décidé (question posée en mode interactif).
WITH_OFFICE=""; WITH_CADDY=""; WITH_BROWSER=""; CADDY_CERT=""; CADDY_KEY=""
SANDBOX_MODE=""; DB_MODE=""; DO_SYSTEM=1; DO_APT=1; OFFLINE_DIR=""; PULL_REF="${ELPIS_SANDBOX_PULL_REF:-}"
ASSUME_YES=0; DRY_RUN=0; DO_CONFIGURE=""; AFTER=""; PLAIN=0   # AFTER : service | start | none
DATA_DIR="$ROOT"; NEW_DATA_DIR=""; CONFIGURE_ARGS=(); ARGS_INSTALL=("$@"); MODE_INSTALL=""; DEPLACE=0; HORS_STANDARD=0   # MODE_INSTALL : standard | essai ; DEPLACE : relancé après le déplacement
while [ $# -gt 0 ]; do
    case "$1" in
        --with-office)  WITH_OFFICE=1 ;;  --no-office)  WITH_OFFICE=0 ;;
        --with-caddy)   WITH_CADDY=1 ;;   --no-caddy)   WITH_CADDY=0 ;;
        --caddy-cert|--caddy-key)
                        [ $# -ge 2 ] && [ -n "$2" ] || { echo "$1 attend un fichier." >&2; exit 2; }
                        case "$2" in /*) _f="$2" ;; *) _f="$APPEL/$2" ;; esac
                        _f="$(realpath -m -- "$_f")"
                        [ -e "$_f" ] || { echo "$1 : $_f introuvable." >&2; exit 2; }
                        if [ "$1" = "--caddy-cert" ]; then CADDY_CERT="$_f"; else CADDY_KEY="$_f"; fi
                        shift ;;
        --data-dir)     NEW_DATA_DIR="${2:?--data-dir attend un dossier}"; shift ;;
        --data-dir=*)   NEW_DATA_DIR="${1#*=}"; [ -n "$NEW_DATA_DIR" ] || { echo "--data-dir attend un dossier" >&2; exit 2; } ;;
        --with-agpl|--no-agpl)
                        echo "$1 ignorée : les extras AGPL (PyMuPDF, pdf2docx) ne sont plus installés." >&2 ;;
        --with-voice|--no-voice)
                        echo "$1 ignorée : le moteur vocal s'installe sur une machine dédiée (deploy/voice/README.md)." >&2 ;;
        --with-browser) WITH_BROWSER=1 ;; --no-browser) WITH_BROWSER=0 ;;
        --no-sandbox)   SANDBOX_MODE=none ;;
        --db)           DB_MODE="${2:?--db attend sqlite, postgres-local ou external}"; shift ;;
        --db=*)         DB_MODE="${1#*=}" ;;
        --sandbox)      SANDBOX_MODE="${2:?--sandbox attend build, pull ou none}"; shift ;;
        --sandbox=*)    SANDBOX_MODE="${1#*=}" ;;
        --pull)         SANDBOX_MODE=pull
                        if [ $# -gt 1 ] && [ "${2#-}" = "$2" ]; then PULL_REF="$2"; shift; fi ;;
        --pull=*)       SANDBOX_MODE=pull; PULL_REF="${1#*=}" ;;
        --skip-system)  DO_SYSTEM=0 ;;
        --no-apt)       DO_APT=0 ;;
        --offline)      OFFLINE_DIR="${2:?--offline attend un dossier}"; shift ;;
        --offline=*)    OFFLINE_DIR="${1#*=}" ;;
        -y|--yes)       ASSUME_YES=1 ;;
        --plain)        PLAIN=1 ;;
        --dry-run)      DRY_RUN=1 ;;
        --configure)    DO_CONFIGURE=1 ;; --no-configure) DO_CONFIGURE=0 ;;
        --standard)     AFTER=service; MODE_INSTALL=standard ;;
        --service)      AFTER=service ;;
        --start)        AFTER=start; HORS_STANDARD=1 ;;
        --no-start)     AFTER=none; HORS_STANDARD=1 ;;
        --)             shift; CONFIGURE_ARGS=("$@"); break ;;
        -h|--help)      sed -n '3,/^#  Journal complet/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Option inconnue : $1 (voir --help)" >&2; exit 2 ;;
    esac
    shift
done
CADDY_ARGS=()
if [ -n "$CADDY_CERT$CADDY_KEY" ]; then
    [ -n "$CADDY_CERT" ] && [ -n "$CADDY_KEY" ] || { echo "--caddy-cert et --caddy-key vont ensemble." >&2; exit 2; }
    [ "$WITH_CADDY" != 0 ] || { echo "--caddy-cert ne va pas avec --no-caddy." >&2; exit 2; }
    WITH_CADDY=1
    CADDY_ARGS=(--cert "$CADDY_CERT" --key "$CADDY_KEY")
fi
[ "$MODE_INSTALL" != standard ] || [ "$HORS_STANDARD" -eq 0 ] || { echo "--standard ne va pas avec --start ni --no-start." >&2; exit 2; }
case "$SANDBOX_MODE" in ""|build|pull|none) ;; *) echo "--sandbox : build, pull ou none." >&2; exit 2 ;; esac
case "$DB_MODE" in
    ""|sqlite|postgres-local|external) ;;
    postgres|postgresql) DB_MODE=postgres-local ;;
    mariadb|mariadb-local|mysql)
        echo "--db : MariaDB/MySQL n'est plus pris en charge (sqlite, postgres-local ou external)." >&2; exit 2 ;;
    *) echo "--db : sqlite, postgres-local ou external." >&2; exit 2 ;;
esac
# Configuration en place : config.json, ou son lien vers le dossier de la console (services systemd), même illisible d'ici.
config_presente() { [ -f "$ROOT/config.json" ] || [ -L "$ROOT/config.json" ]; }
# conf_json CODE : CODE Python avec conf() : config.json, ou le fichier au bout du seul lien que service install pose (vers /etc/elpis/config), ouvert sans suivre de lien ni attendre (ni FIFO, ni /dev/zero, ni périphérique qui agit à l'ouverture), fichier ordinaire, 4 Mio et 20 s au plus.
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
        morceaux = []
        while True:
            m = os.read(fd, 1 << 20)
            if not m:
                break
            morceaux.append(m)
        return json.loads(b"".join(morceaux))
    finally:
        os.close(fd)
'"$1" "$ROOT/config.json"
}
# Base encore réglée sur un moteur retiré (config.json, APP_DB_BACKEND) : refus avant toute modification.
DB_RETIRE="$( { printf '%s\n' "${APP_DB_BACKEND:-}"
    if config_presente && command -v python3 >/dev/null; then
        # unreadable config: no retired backend detected here
        conf_json 'print((conf().get("database") or {}).get("backend") or "")' 2>/dev/null
    fi; } | tr -d ' ' | tr '[:upper:]' '[:lower:]' | grep -xE 'mysql|mariadb' | head -n1)"
if [ -n "$DB_RETIRE" ]; then
    echo "Base « $DB_RETIRE » : MariaDB/MySQL n'est plus pris en charge. Avec la version précédente d'Elpis, quittez-le d'abord (console › Base de données › « Revenir à SQLite », ou ./elpis db transfer puis ./elpis db use vers PostgreSQL), puis relancez l'installation (docs/operations/upgrading.md)." >&2
    exit 2
fi
if [ -n "$OFFLINE_DIR" ]; then
    OFFLINE_DIR="$(cd "$OFFLINE_DIR" 2>/dev/null && pwd -P)" \
        || { echo "Dossier hors-ligne introuvable." >&2; exit 2; }
fi
INTERACTIVE=1
{ [ "$ASSUME_YES" -eq 1 ] || [ ! -t 0 ] || [ "$DRY_RUN" -eq 1 ]; } && INTERACTIVE=0

# Options de configure pour l'écran et le journal : valeurs des secrets masquées.
args_masques() {
    local a masquer=0 out=()
    for a in "$@"; do
        if [ "$masquer" -eq 1 ]; then out+=("********"); masquer=0; continue; fi
        case "$a" in
            --llm-api-key|--cloud-api-key|--admin-password) out+=("$a"); masquer=1 ;;
            --llm-api-key=*|--cloud-api-key=*|--admin-password=*) out+=("${a%%=*}=********") ;;
            *) out+=("$a") ;;
        esac
    done
    printf '%s' "${out[*]}"
}

# Messages sans caractère de contrôle (C0 sauf tabulation, DEL, C1) : un nom choisi par un service n'ajoute ni ligne ni séquence au terminal ou au journal.
_propre() { local LC_ALL=C c1=$'\xc2[\x80-\x9f]' c0=$'[\x01-\x08\x0a-\x1f\x7f]'; MSG="${*//$c1/?}"; MSG="${MSG//$c0/?}"; }
info() { local MSG; _propre "$@"; printf '\033[1;34m[install]\033[0m %s\n' "$MSG"; }
ok()   { local MSG; _propre "$@"; printf '\033[1;32m[  ok   ]\033[0m %s\n' "$MSG"; }
warn() { local MSG; _propre "$@"; printf '\033[1;33m[ warn  ]\033[0m %s\n' "$MSG" >&2; }
die()  { local MSG; _propre "$@"; printf '\033[1;31m[erreur ]\033[0m %s\n' "$MSG" >&2; exit 1; }
# Unités systemd à un compte par service installées (ELPIS_COMPTES=separes dans main, admin ou toolhost).
unites_separees() { grep -qsx 'Environment="ELPIS_COMPTES=separes"' /etc/systemd/system/elpis-{main,admin,toolhost}.service; }

# Data folder outside the code folder: asked for on the command line, or named in .env.
data_elsewhere() { [ -n "$NEW_DATA_DIR" ] || env_pose ELPIS_DATA_DIR; }
# env_pose NOM : .env pose NOM (ligne hors commentaire, export admis).
env_pose() { grep -qsE "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=" "$ROOT/.env"; }

# ── Journal ──────────────────────────────────────────────────────────────────
# journal_install : chemin du journal : root, /var/log/elpis-install.log ; sinon logs/install.log des données restées dans le code, à défaut .install.log à la racine (seul pour une instance neuve, sous un compte par service ou avec les données ailleurs : jamais de logs/ créé dans le code) ; dossier de ce compte (root : de root) fermé en écriture aux autres (groupe privé du compte admis, umask 002), fichier ordinaire de ce compte à un seul lien, créé 0600 : jamais un lien qu'un service aurait posé vers ld.so.preload ou authorized_keys ; tout refusé : rien, journal désactivé.
journal_install() {
    local d f moi masque refus=""; moi="$(id -u)"
    if [ "$moi" -eq 0 ]; then set -- /var/log/elpis-install.log; masque=8#002
    elif unites_separees || data_elsewhere || [ ! -d "$ROOT/logs" ]; then set -- "$ROOT/.install.log"; masque=8#022
    else set -- "$ROOT/logs/install.log" "$ROOT/.install.log"; masque=8#022; fi
    for f in "$@"; do
        d="${f%/*}"; refus+="${refus:+, }$f"
        [ -d "$d" ] && [ ! -L "$d" ] && [ "$(stat -c %u -- "$d")" = "$moi" ] || continue
        [ $(( 8#$(stat -c %a -- "$d") & masque )) -eq 0 ] || { [ "$moi" -ne 0 ] && [ "$(stat -c %G -- "$d")" = "$(id -un)" ] \
            && [ $(( 8#$(stat -c %a -- "$d") & 8#002 )) -eq 0 ]; } || continue
        if [ -e "$f" ] || [ -L "$f" ]; then
            [ -f "$f" ] && [ ! -L "$f" ] && [ "$(stat -c '%u %h' -- "$f")" = "$moi 1" ] || continue
        else
            ( umask 077 && : >> "$f" ) || continue
        fi
        chmod 0600 -- "$f" && printf '%s\n' "$f" && return 0
    done
    warn "Journal de l'installation désactivé : $refus refusé (dossier d'un autre compte ou ouvert à d'autres, lien, fichier spécial ou à plusieurs liens)."
    return 1
}
JOURNAL_INSTALL=""
# Tout ce qui s'affiche part aussi dans le journal FICHIER (l'assistant écrit sur /dev/tty : ses écrans et les mots de passe n'y passent pas), filtré en une passe (deploy/droits.py filtre) : un texte venu des services n'y écrit aucune séquence ; installation interactive au terminal : affichée par deploy/suivi.py (écran de suivi après l'assistant), journal tenu même s'il s'arrête ; filtres lancés d'une copie privée, retirée à leur fin : le déplacement du dépôt par l'installation standard ne les touche pas.
ecrire_journal() {
    local filtres=(droits.py) d=""
    if ! command -v python3 >/dev/null 2>&1; then exec > >(tee -a "$1") 2>&1; return; fi
    [ -t 1 ] && [ "$INTERACTIVE" -eq 1 ] && [ "$PLAIN" -eq 0 ] && filtres+=(suivi.py tui.py)
    d="$(mktemp -d)" && (cd -- "$ROOT/deploy" && cp -- "${filtres[@]}" "$d/") \
        || { [ -z "$d" ] || rm -rf -- "$d"; die "Journal de l'installation : filtres non copiés dans un dossier temporaire (voir ci-dessus) ; rien n'est installé."; }
    if [ "${#filtres[@]}" -gt 1 ] && suivi_preparer; then
        exec > >(python3 -I "$d/droits.py" filtre | tee -i -p -a "$1" \
            | python3 -I "$d/suivi.py" --journal "$1" --acquit "$SUIVI_ACQUIT"; rm -rf -- "$d") 2>&1
    else exec > >(python3 -I "$d/droits.py" filtre | tee -a "$1"; rm -rf -- "$d") 2>&1; fi
}
# suivi_preparer : dossier d'acquittement (0700) et clé des repères, posés tout ou rien.
suivi_preparer() {
    local d c
    d="$(mktemp -d)" || return 1
    c="$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')"
    if [ "${#c}" -eq 16 ] && ( umask 077 && printf '%s' "$c" > "$d/cle" ); then SUIVI_ACQUIT="$d"; SUIVI_CLE="$c"; return 0; fi
    rm -rf -- "$d"
    return 1
}
# Écran de suivi : SUIVI=1 une fois son plan annoncé ; ses repères « == … == [clé] » passent par la sortie (et le journal), dans l'ordre des lignes ; la clé (dossier 0700 d'acquittement) les distingue d'une sortie qui les imiterait.
SUIVI=0; SUIVI_N=0; SUIVI_ACQUIT=""; SUIVI_CLE=""; SUIVI_STTY=""
suivi_repere()  { printf '== %s == [%s]\n' "$1" "$SUIVI_CLE"; }
suivi_etape()   { [ "$SUIVI" -eq 0 ] || suivi_repere "Étape : $1"; }
suivi_pause()   { [ "$SUIVI" -eq 0 ] || suivi_attendre "Question à l'écran"; }
suivi_reprise() { [ "$SUIVI" -eq 0 ] || { suivi_repere "Suite de l'installation"; suivi_plan; }; }
suivi_bilan()   { [ "$SUIVI" -eq 0 ] || suivi_repere Bilan; }
suivi_texte()   { [ "$SUIVI" -eq 0 ] || suivi_attendre "Texte"; }
suivi_fin()     { [ "$SUIVI" -eq 0 ] || { SUIVI=0; suivi_attendre Fin; }; }
# suivi_attendre REPÈRE : repère numéroté, attendu le temps que l'écran rende le terminal ; écran muet 5 s : terminal remis comme au départ, plus d'écran.
suivi_attendre() {
    local i
    SUIVI_N=$((SUIVI_N + 1))
    suivi_repere "$1 ($SUIVI_N)"
    for ((i = 0; i < 100; i++)); do [ -e "$SUIVI_ACQUIT/ack-$SUIVI_N" ] && return 0; sleep 0.05; done
    SUIVI=0
    { printf '\033[0m\033[?25h\033[?1049l'; stty "${SUIVI_STTY:-sane}"
      printf '\n  Écran de suivi arrêté : la sortie complète de l\x27installation est dans %s.\n' "${JOURNAL_INSTALL:-son journal}"; } 2>/dev/null </dev/tty >/dev/tty  # no terminal left: nothing to restore
    return 1
}
# Dossier d'acquittement hérité de la relance : dossier de ce compte, 0700, pas un lien ; sinon pas d'écran.
suivi_dossier_sur() { [ -d "$1" ] && [ ! -L "$1" ] && [ "$(stat -c '%u %a' -- "$1")" = "$(id -u) 700" ]; }
# Relance de l'installation standard depuis son dossier : sorties déjà filtrées et journalisées par le premier passage, même journal ; rouvert si le déplacement l'a copié (autre système de fichiers : journal suivi jusque-là effacé).
if [ -n "${ELPIS_INSTALL_RELANCE+x}" ]; then
    JOURNAL_INSTALL="${ELPIS_JOURNAL_HERITE:-}"; MODE_INSTALL=standard; DEPLACE=1; [ -n "$AFTER" ] || AFTER=service
    if [ -n "${ELPIS_SUIVI_ACQUIT:-}" ] && suivi_dossier_sur "$ELPIS_SUIVI_ACQUIT"; then
        SUIVI_ACQUIT="$ELPIS_SUIVI_ACQUIT"; SUIVI_CLE="$(cat -- "$SUIVI_ACQUIT/cle" 2>/dev/null)"  # no key file: empty, the progress screen stays off
    fi
    [ "${ELPIS_JOURNAL_ROUVRIR:-0}" != 1 ] || [ -z "$JOURNAL_INSTALL" ] || ecrire_journal "$JOURNAL_INSTALL"
    info "Installation standard : dépôt déplacé de ${ELPIS_DEPLACE_DE:-?} vers $ROOT ; l'installation continue de là (ensuite : cd $ROOT)."
    unset ELPIS_INSTALL_RELANCE ELPIS_JOURNAL_HERITE ELPIS_JOURNAL_ROUVRIR ELPIS_APPEL_HERITE ELPIS_DEPLACE_DE ELPIS_SUIVI_ACQUIT
elif [ "$DRY_RUN" -eq 0 ] && JOURNAL_INSTALL="$(journal_install)"; then
    { echo; echo "===== install.sh $(date -Is) $(args_masques "$@") ====="; } >> "$JOURNAL_INSTALL"
    ecrire_journal "$JOURNAL_INSTALL"
fi
WARNINGS=()
note_warn() { warn "$*"; WARNINGS+=("$*"); }
# --dry-run : raisons qui arrêteraient l'installation réelle ; ce que sudo y ferait, indispensable ou non.
DRY_BLOQUANTS=(); DRY_SUDO_REQUIS=(); DRY_SUDO_FACULTATIF=(); DRY_SANS=(); DRY_RESEAU=()
bloquer() { warn "$*"; DRY_BLOQUANTS+=("$*"); }
have() { command -v "$1" >/dev/null 2>&1; }
# Mot entre guillemets simples pour sh -c.
cite_sh() { printf "'%s'" "${1//\'/\'\\\'\'}"; }

# ask_yn QUESTION DÉFAUT(0|1) → 0/1 sur stdout
ask_yn() {
    local q="$1" d="$2" hint a
    if [ "$INTERACTIVE" -eq 0 ]; then echo "$d"; return; fi
    [ "$d" -eq 1 ] && hint="O/n" || hint="o/N"
    while :; do
        read -r -p "  $q [$hint] : " a </dev/tty >&2 || a=""
        case "${a,,}" in
            "") echo "$d"; return ;;
            o|oui|y|yes) echo 1; return ;;
            n|non|no) echo 0; return ;;
        esac
    done
}
# ask_choice QUESTION DÉFAUT VAL1:LIBELLÉ1 VAL2:LIBELLÉ2 … → valeur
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
        read -r -p "  Choix [$di] : " a </dev/tty >&2 || a=""
        a="${a:-$di}"
        if [[ "$a" =~ ^[0-9]+$ ]] && [ "$a" -ge 1 ] && [ "$a" -le "${#vals[@]}" ]; then
            echo "${vals[$((a-1))]}"; return
        fi
    done
}

# Nettoyage : le fichier de réponses porte des secrets (mots de passe, clé API) ; l'archive de Node.js n'a servi qu'à cette installation.
ANSWERS=""; SUDO_KEEPALIVE=""; ELPIS_NODE_CACHE=""
# Ctrl-C ignoré ici (un second appui laisserait les réponses, secrets compris) ; les secrets d'abord, l'écran de suivi ensuite.
cleanup() {
    trap '' INT
    [ -n "$SUDO_KEEPALIVE" ] && kill "$SUDO_KEEPALIVE" 2>/dev/null  # keep-alive already gone is fine
    [ -n "$ANSWERS" ] && rm -rf -- "${ANSWERS%/*}"
    [ -n "$ELPIS_NODE_CACHE" ] && rm -rf "$ELPIS_NODE_CACHE"
    suivi_fin
    [ -n "$SUIVI_ACQUIT" ] && rm -rf -- "$SUIVI_ACQUIT"
    return 0
}
trap cleanup EXIT

# =============================================================================
#  0. Système
# =============================================================================
OS_ID=""; OS_VER=""; OS_NAME="inconnu"
# PREREQUIS_OS_RELEASE : le même fichier que deploy/prerequis-apt.sh (les tests y simulent un autre système).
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
info "=== Installation d'Elpis dans $ROOT ==="
info "Système : $OS_NAME"
if ! os_supported; then
    warn "Système non testé : Debian 12/13 et Ubuntu 24.04 sont pris en charge."
    warn "Sur un autre système, installez l'équivalent de deploy/prerequis-apt.txt, puis relancez avec --skip-system."
    if [ "$DO_SYSTEM" -eq 1 ] && [ "$DRY_RUN" -eq 1 ]; then
        bloquer "Système non pris en charge : sans --skip-system, l'installation demande s'il faut continuer (--yes : non)."
    elif [ "$DO_SYSTEM" -eq 1 ] && [ "$(ask_yn "Continuer quand même ?" 0)" -eq 0 ]; then
        exit 1
    fi
fi

# =============================================================================
#  0 bis. Droits — vérifiés AVANT toute question
# =============================================================================
# Compte unique des services systemd déjà installés (User= de main, admin ou toolhost, comme « ./elpis ») : gardé sans ELPIS_USER explicite ; rien pour des unités à un compte par service (l'opérateur reste celui de l'installation).
compte_des_unites() {
    local s u
    unites_separees && return 0
    for s in main admin toolhost; do
        [ -f "/etc/systemd/system/elpis-$s.service" ] || continue
        u="$(systemctl show -p User --value "elpis-$s.service" 2>/dev/null)"  # unit not loaded: read from the unit file on the next line
        [ -n "$u" ] || u="$(sed -n 's/^User=//p' "/etc/systemd/system/elpis-$s.service" | tail -n 1)"
        echo "$u"; return 0
    done
}
# Utilisateur normal : sudo demandé maintenant, une fois, puis gardé actif
# pendant toute l'installation (la construction de l'image dure plus que les
# 15 min de vie d'un jeton sudo, et les étapes système suivantes échouaient).
# Root (sudo ./install.sh) : l'application tourne sous ELPIS_USER, sinon le
# compte des unités en place, sinon celui qui a lancé sudo ou le propriétaire
# du dépôt, jamais en root.
SUDO=""; AS_ROOT=0; ADMIN_OK=0; APP_USER="$(id -un)"; APP_HOME="${HOME:-}"
COMPTE_UNITES="$(compte_des_unites)"
if [ "$(id -u)" -eq 0 ]; then
    AS_ROOT=1; ADMIN_OK=1
    APP_USER="${ELPIS_USER:-${COMPTE_UNITES:-${SUDO_USER:-}}}"
    { [ -n "$APP_USER" ] && [ "$APP_USER" != root ]; } || APP_USER="$(stat -c %U "$ROOT")"
    if [ "$APP_USER" = root ] || ! id "$APP_USER" >/dev/null 2>&1; then
        die "Lancé en root sans compte pour faire tourner Elpis (le dépôt appartient à root). Clonez le dépôt avec un compte normal et lancez ./install.sh depuis ce compte, ou indiquez-le : ELPIS_USER=nom sudo ./install.sh"
    fi
    APP_HOME="$(getent passwd "$APP_USER" | cut -d: -f6)"
    info "Lancé en root : étapes système en root, application sous « $APP_USER »."
elif have sudo; then
    if [ "$DRY_RUN" -eq 1 ]; then
        ADMIN_OK=1     # sudo serait demandé : jamais appelé en --dry-run
    else
        info "Droits administrateur : sudo est demandé maintenant, une seule fois."
        # sudo -n true d'abord : NOPASSWD dans sudoers.d et groupe sudo (images cloud), sudo -v exige quand même un mot de passe (verifypw).
        if sudo -n true 2>/dev/null || sudo -v; then
            ADMIN_OK=1; SUDO="sudo"
            # Hors des sorties du script : son « sleep » ne retient pas le journal ni un tube après la fin.
            ( while kill -0 "$$" 2>/dev/null; do sudo -n -v 2>/dev/null; sleep 60; done ) >/dev/null 2>&1 &  # keep-alive: a failed refresh surfaces at the next sudo call
            SUDO_KEEPALIVE=$!
        fi
    fi
fi
if [ "$ADMIN_OK" -eq 0 ]; then
    if have sudo; then warn "sudo refusé : pas de droits administrateur."; else warn "sudo absent : pas de droits administrateur."; fi
    if [ "$INTERACTIVE" -eq 1 ]; then
        go=""
        if [ "$PLAIN" -eq 0 ] && have python3; then
            go="$(python3 "$ROOT/deploy/wizard.py" ask --title "Elpis — installation" \
                --question "Pas de droits administrateur (sudo $(have sudo && echo refusé || echo absent))." \
                "quit:Arrêter:relancer depuis un compte sudoer, ou sudo ./install.sh" \
                "limited:Continuer sans:paquets apt déjà posés ; Caddy, base locale et services désactivés")" \
                || go=quit
        else
            [ "$(ask_yn "Continuer SANS droits administrateur ? (paquets apt à poser avant ; Caddy, base locale et services systemd désactivés)" 0)" -eq 1 ] && go=limited
        fi
        [ "$go" = limited ] || die "Installation arrêtée : relancez depuis un compte autorisé à utiliser sudo, ou « sudo ./install.sh »."
    else
        needs=()
        [ "$WITH_CADDY" = 1 ] && needs+=("Caddy")
        [ "$DB_MODE" = postgres-local ] && needs+=("base locale")
        [ "$AFTER" = service ] && needs+=("services systemd")
        if [ "${#needs[@]}" -gt 0 ]; then
            [ "$DRY_RUN" -eq 1 ] || die "Pas de droits administrateur, or l'installation en demande pour : ${needs[*]}. Lancez avec sudo, ou retirez ces options."
            bloquer "Pas de droits administrateur (sudo absent), or l'installation en demande pour : ${needs[*]}."
        fi
    fi
fi

# =============================================================================
#  0 ter. Prérequis système — paquets apt installés par apt-get
# =============================================================================
# Option d'install.sh qui retire le composant d'un groupe de deploy/prerequis-apt.txt.
option_sans() {
    case "$1" in
        sandbox) echo "--sandbox none" ;; apercus-office) echo "--no-office" ;;
        https) echo "--no-caddy" ;; postgresql-local) echo "--db sqlite" ;;
        construction-hote) echo "--offline <paquet de cette version>" ;;
    esac
}

# Groupes dont les noms valent sur ce système : tous sur Debian 12/13 et Ubuntu 24.04, le socle seul ailleurs.
apt_groupes() {
    local g
    for g in "$@"; do { [ "$g" = socle ] || prerequis_os_connu; } && echo "$g"; done
}

# apt-get sans question, sous sudo s'il le faut ; le verrou de dpkg (mises à jour automatiques du premier démarrage) est attendu 5 min.
apt_get() {
    $SUDO env DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1 apt-get -y -q -o DPkg::Lock::Timeout=300 \
        -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold "$@"
}

# apt-get update, réessayé 5 min tant que les listes sont verrouillées (DPkg::Lock::Timeout n'y vaut pas : mises à jour automatiques du premier démarrage).
apt_mettre_a_jour() {
    local essai sortie rc
    for essai in $(seq 30); do
        sortie="$(apt_get update 2>&1)"; rc=$?
        printf '%s\n' "$sortie"
        [ "$rc" -eq 0 ] && return 0
        case "$sortie" in *"/var/lib/apt/lists/lock"*) ;; *) return "$rc" ;; esac
        [ "$essai" -eq 1 ] && info "Listes apt verrouillées (mise à jour automatique en cours ?) : attente, 5 min au plus…"
        sleep 10
    done
    return 1
}

# Installe les lignes données : apt-get update la première fois, puis la première alternative que proposent les dépôts.
APT_A_JOUR=0; APT_MAJ_KO=0; APT_INTROUVABLES=()
apt_installer() {
    local choix=() paquets=() c
    if [ "$APT_A_JOUR" -eq 0 ]; then
        info "apt-get update…"
        if ! apt_mettre_a_jour; then
            APT_MAJ_KO=1
            warn "apt-get update a échoué : listes de paquets déjà présentes utilisées."
        fi
        APT_A_JOUR=1
    fi
    mapfile -t choix < <(prerequis_choix "$@")
    for c in "${choix[@]}"; do
        case "$c" in
            "!"*) APT_INTROUVABLES+=("$(prerequis_libelle "${c#!}")") ;;
            *) case " ${paquets[*]} " in *" $c "*) ;; *) paquets+=("$c") ;; esac ;;
        esac
    done
    [ "${#paquets[@]}" -gt 0 ] || return 1
    info "apt-get install ${paquets[*]}"
    apt_get install --no-install-recommends "${paquets[@]}"
}

# Paquets apt absents des groupes donnés, en une ligne : « aucun », ou leur nombre et leurs noms.
apt_resume() {
    local manquants=() groupes=() l liste=""
    mapfile -t groupes < <(apt_groupes "$@")
    mapfile -t manquants < <(prerequis_manquants "${groupes[@]}")
    [ "${#manquants[@]}" -gt 0 ] || { echo aucun; return 0; }
    for l in "${manquants[@]}"; do liste+="${liste:+, }$(prerequis_libelle "$l")"; done
    echo "${#manquants[@]} : $liste"
}

# --dry-run : les commandes apt-get qui seraient lancées, avec les noms que proposent les dépôts (apt-cache, lecture seule).
apt_dry_run() {
    local groupes=() choix=() paquets=() absents=() c l
    while [ "$1" != -- ]; do groupes+=("$1"); shift; done; shift
    mapfile -t choix < <(prerequis_choix "$@")
    for c in "${choix[@]}"; do
        case "$c" in "!"*) l="${c#!}"; absents+=("$(prerequis_libelle "$l")"); c="${l%% *}" ;; esac
        case " ${paquets[*]} " in *" $c "*) ;; *) paquets+=("$c") ;; esac
    done
    etape "paquets apt (groupes ${groupes[*]}) : $# manquant(s), apt-get update puis apt-get install --no-install-recommends ${paquets[*]}"
    if ! compgen -G "/var/lib/apt/lists/*Packages*" >/dev/null; then
        info "Listes apt vides : noms confirmés par apt-get update (ici, la première forme de chaque « a | b »)."
    elif [ "${#absents[@]}" -gt 0 ]; then
        warn "Absents des listes apt actuelles : ${absents[*]} (apt-get update les rafraîchira ; sinon l'installation s'arrêtera)."
    fi
    for l in "${groupes[@]}"; do
        [ "$l" != socle ] && [ -n "$(prerequis_manquants "$l")" ] && DRY_SANS+=("$(option_sans "$l")")
    done
    [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIS+=("paquets apt")
    DRY_RESEAU+=("dépôts apt (ou miroir du LAN)")
}

# Paquets apt absents des groupes donnés : installés ; sans droits, avec --no-apt ou si apt échoue, liste, commande, puis arrêt (--dry-run : affichage seul).
installer_prerequis() {
    [ "$DO_SYSTEM" -eq 1 ] || return 0
    if ! have dpkg-query; then
        note_warn "dpkg-query absent : prérequis système ni vérifiés ni installés (deploy/prerequis-apt.txt)."
        return 0
    fi
    local manquants=() groupes=() autres=() sans=() l raison=""
    mapfile -t groupes < <(apt_groupes "$@")
    for l in "$@"; do [ "$l" = socle ] || prerequis_os_connu || autres+=("$l"); done
    [ "${#autres[@]}" -eq 0 ] \
        || note_warn "Noms de paquets de Debian 12/13 et Ubuntu 24.04 : sur $OS_NAME, seul le socle est installé ; installez l'équivalent des groupes ${autres[*]} (deploy/prerequis-apt.txt)."
    mapfile -t manquants < <(prerequis_manquants "${groupes[@]}")
    if [ "${#manquants[@]}" -eq 0 ]; then
        if [ "$DRY_RUN" -eq 1 ]; then etape "paquets apt (groupes ${groupes[*]}) : tous présents, rien à installer"
        else ok "Prérequis système présents (paquets apt : ${groupes[*]})."; fi
        return 0
    fi
    if [ "$DO_APT" -eq 0 ]; then raison="--no-apt"
    elif [ "$ADMIN_OK" -eq 0 ]; then raison="pas de droits administrateur"
    elif ! have apt-get; then raison="apt-get absent"
    elif [ "$DRY_RUN" -eq 1 ]; then
        apt_dry_run "${groupes[@]}" -- "${manquants[@]}"
        return 0
    else
        info "Paquets système à installer (groupes ${groupes[*]}), par apt-get : $(apt_resume "${groupes[@]}")"
        APT_INTROUVABLES=()
        apt_installer "${manquants[@]}"
        mapfile -t manquants < <(prerequis_manquants "${groupes[@]}")
        if [ "${#manquants[@]}" -eq 0 ]; then
            ok "Paquets système installés (groupes ${groupes[*]})."
            return 0
        fi
        raison="apt-get"
    fi
    for l in "${groupes[@]}"; do
        [ "$l" != socle ] && [ -n "$(prerequis_manquants "$l")" ] && sans+=("$(option_sans "$l")")
    done
    [ "$DRY_RUN" -eq 0 ] || etape "paquets apt (groupes ${groupes[*]}) : ${#manquants[@]} manquant(s), NON installés ($raison)"
    warn "Paquets système manquants (deploy/prerequis-apt.txt, groupes : ${groupes[*]}) :"
    for l in "${manquants[@]}"; do printf '    %s\n' "$(prerequis_libelle "$l")" >&2; done
    if [ "$raison" = apt-get ]; then
        if [ "$APT_MAJ_KO" -eq 1 ]; then
            warn "apt-get update a échoué (réseau, miroir ou sources apt : voir ci-dessus) : les paquets n'ont pas pu être cherchés."
        elif [ "${#APT_INTROUVABLES[@]}" -gt 0 ]; then
            warn "Absents des dépôts apt de cette machine : ${APT_INTROUVABLES[*]}$([ "$OS_ID" = ubuntu ] && echo " (dépôt universe activé ?)")."
        fi
        warn "apt-get ne les a pas installés (voir ci-dessus)$([ -n "$OFFLINE_DIR" ] && echo " ; hors ligne, apt passe par le miroir du LAN ou le support de l'OS : vérifiez /etc/apt/sources.list.d") ; installez-les, puis relancez ./install.sh :"
    else
        warn "Installez-les, puis relancez ./install.sh (hors ligne, apt passe par le miroir du LAN ou le support de l'OS) :"
    fi
    printf '    %s\n' "$(prerequis_commande "${manquants[@]}")" >&2
    [ "${#sans[@]}" -eq 0 ] || warn "ou relancez sans le composant concerné : ${sans[*]}"
    if [ "$DRY_RUN" -eq 1 ]; then bloquer "Prérequis système manquants ($raison) : rien ne serait installé."; return 0; fi
    if [ "$raison" = apt-get ]; then die "Prérequis système manquants : apt-get a échoué."; fi
    die "Prérequis système manquants ($raison) : rien n'a été installé."
}
# Bits « autres » d'un chemin (0 s'il est illisible).
bits_autres() { echo $(( 8#$(stat -c %a -- "$1" 2>/dev/null || echo 0) & 7 )); }
# Ce qui ferme le dépôt aux comptes des services : le premier dossier, du dépôt à « / », qu'ils ne traversent pas (comme ./elpis), sinon le dépôt si son code leur est illisible ; échec si rien.
depot_ferme() {
    local d="$ROOT"
    while [ $(( $(bits_autres "$d") & 1 )) -ne 0 ]; do
        [ "$d" = / ] && { [ $(( $(bits_autres "$ROOT/elpis") & 4 )) -ne 0 ] && return 1; echo "$ROOT"; return 0; }
        d="$(dirname -- "$d")"
    done
    echo "$d"
}
# Rappel après le déplacement de l'installation standard : où est maintenant le dépôt.
deplace_ici() { [ "$DEPLACE" -eq 0 ] || echo " ; le dépôt est maintenant dans $ROOT (cd $ROOT)"; }
# Dossier de l'installation standard : ELPIS_DOSSIER_INSTALL (/opt/elpis), normalisé sans suivre de lien s'il est absolu.
cible_install() { local c="${ELPIS_DOSSIER_INSTALL:-/opt/elpis}"; case "$c" in /*) realpath -ms -- "$c" ;; *) printf '%s\n' "$c" ;; esac; }
# Raison du refus de ce dossier (rien s'il convient) : chemin absolu hors du dépôt, absent ou dossier vide ; dossiers au-dessus, liens suivis, traversables par les comptes des services et non modifiables par tous (sauf sticky).
refus_cible() {
    local c="$1" r d m
    case "$c" in /?*) ;; *) echo "$c n'est pas un chemin absolu"; return 0 ;; esac
    r="$(realpath -m -- "$c")"
    case "$r/" in "$ROOT"/*) echo "$c est dans le dépôt"; return 0 ;; esac
    case "$ROOT/" in "$r"/*) echo "$c contient le dépôt"; return 0 ;; esac
    if [ -e "$c" ] || [ -L "$c" ]; then
        { [ -d "$c" ] && [ ! -L "$c" ] && [ -z "$(ls -A -- "$c" 2>/dev/null)" ]; } || { echo "$c existe déjà et n'est pas un dossier vide"; return 0; }  # unreadable folder reads as empty; the later write fails with its own error
    fi
    d="$(dirname -- "$r")"
    while [ ! -e "$d" ]; do d="$(dirname -- "$d")"; done
    while :; do
        m=$(( 8#$(stat -c %a -- "$d" 2>/dev/null || echo 0) ))  # unreadable folder: mode 0, refused below
        [ $(( m & 1 )) -ne 0 ] || { echo "$d n'est pas traversable par les comptes des services"; return 0; }
        [ $(( m & 8#1002 )) -ne 2 ] || { echo "$d est modifiable par tous les comptes"; return 0; }
        [ "$d" = / ] && return 1
        d="$(dirname -- "$d")"
    done
}
# Installation standard : dossier vérifié d'abord (refus_cible), venv/ d'un passage interrompu retiré (chemins périmés), dépôt déplacé, puis install.sh relancé de là, mêmes options (chemins des options rendus absolus, ceux du dépôt suivis), même journal.
vers_dossier_standard() {
    local cible parent s="" a suite="" fin=0 args=() appel="$APPEL" journal rouvrir=0 refus inode="" acquit
    cible="$(cible_install)"; parent="$(dirname -- "$cible")"
    [ "$AS_ROOT" -eq 1 ] || s=sudo
    [ "$DEPLACE" -eq 0 ] || die "Installation standard : $cible n'est pas accessible aux comptes des services ($ferme) ; rien n'est installé. Choisissez un dossier qu'ils traversent : ELPIS_DOSSIER_INSTALL=/autre/dossier ./install.sh --standard."
    ! refus="$(refus_cible "$cible")" || die "Installation standard : $refus ; rien n'est installé. Libérez-le, ou choisissez un autre dossier (ELPIS_DOSSIER_INSTALL=/autre/dossier), puis relancez ./install.sh."
    [ ! -d "$cible" ] || $s rmdir -- "$cible" || die "Installation standard : $cible non retiré (voir ci-dessus) ; rien n'est installé."
    [ ! -d "$ROOT/venv" ] || $s rm -rf -- "$ROOT/venv" || die "Installation standard : $ROOT/venv non retiré (voir ci-dessus) ; rien n'est installé."
    [ -d "$parent" ] || $s sh -c 'umask 022 && mkdir -p -- "$1"' sh "$parent" || die "Installation standard : $parent non créé (voir ci-dessus) ; rien n'est installé."
    case "$JOURNAL_INSTALL" in "$ROOT"/*) inode="$(stat -c %d:%i -- "$JOURNAL_INSTALL" 2>/dev/null)" ;; esac  # no journal yet: empty inode, nothing to reopen
    $s mv -T -- "$ROOT" "$cible" || die "Installation standard : dépôt non déplacé vers $cible (voir ci-dessus) ; rien n'est installé."
    cd -- "$cible" || die "Installation standard : $cible inaccessible."
    for a in ${ARGS_INSTALL[@]+"${ARGS_INSTALL[@]}"}; do
        if [ "$fin" -eq 0 ]; then
            case "$suite" in --offline) a="--offline=$OFFLINE_DIR" ;; --caddy-cert) a="$CADDY_CERT" ;; --caddy-key) a="$CADDY_KEY" ;; esac
            case "$suite:$a" in
                :--) fin=1 ;;
                :--offline) suite="$a"; continue ;;
                :--caddy-cert|:--caddy-key) suite="$a" ;;
                :--offline=*) a="--offline=$OFFLINE_DIR" ;;
                *) suite="" ;;
            esac
        fi
        case "$a" in
            "$ROOT"|"$ROOT"/*) a="$cible${a#"$ROOT"}" ;;
            --offline="$ROOT"|--offline="$ROOT"/*) a="--offline=$cible${a#--offline="$ROOT"}" ;;
        esac
        args+=("$a")
    done
    case "$appel" in "$ROOT"|"$ROOT"/*) appel="$cible${appel#"$ROOT"}" ;; esac
    case "$JOURNAL_INSTALL" in "$ROOT"/*) journal="$cible${JOURNAL_INSTALL#"$ROOT"}" ;; *) journal="$JOURNAL_INSTALL" ;; esac
    [ -z "$inode" ] || [ "$(stat -c %d:%i -- "$journal" 2>/dev/null)" = "$inode" ] || rouvrir=1  # journal missing: reopened
    acquit="$SUIVI_ACQUIT"; SUIVI_ACQUIT=""
    cleanup; trap - EXIT INT
    ELPIS_INSTALL_RELANCE=1 ELPIS_JOURNAL_HERITE="$journal" ELPIS_JOURNAL_ROUVRIR="$rouvrir" ELPIS_APPEL_HERITE="$appel" ELPIS_DEPLACE_DE="$ROOT" \
        ELPIS_SUIVI_ACQUIT="$acquit" exec bash "$cible/install.sh" ${args[@]+"${args[@]}"}
}
# Première installation, démarrage pas encore choisi, services possibles : le mode d'abord, qui fixe le dossier (standard : un compte par service, dans le dossier de l'installation standard s'il le faut ; essai : sous ce compte, ./elpis start).
if [ -z "$MODE_INSTALL" ] && [ -z "$AFTER" ] && [ "$INTERACTIVE" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && have systemctl \
        && ! config_presente && [ "${ELPIS_COMPTE_UNIQUE:-0}" != 1 ]; then
    if [ "$(depot_ferme)" ]; then ou="dépôt déplacé dans $(cible_install)"; else ou="sur place, $ROOT"; fi
    q="Où et comment installer Elpis ?"
    standard="Elpis démarre avec la machine ; $ou"; essai="./elpis start à la demande, sous votre compte, sans démarrage automatique"
    rc=3
    if [ "$PLAIN" -eq 0 ] && have python3; then
        MODE_INSTALL="$(python3 "$ROOT/deploy/wizard.py" ask --title "Elpis — installation" --question "$q" \
            "standard:Installation standard (recommandé):$standard" "essai:Essai dans ce dossier:$essai")"; rc=$?
    fi
    [ "$rc" -ne 3 ] || MODE_INSTALL="$(ask_choice "$q" standard "standard:Installation standard (recommandé) : $standard" "essai:Essai dans ce dossier : $essai")"
    case "$MODE_INSTALL" in
        standard) AFTER=service ;;
        essai) AFTER=start ;;
        *) info "Installation annulée : rien n'a été modifié."; exit 0 ;;
    esac
fi
# Services systemd sur une première installation, dépôt fermé aux comptes des services (dossier personnel, 0700 sous Debian) : installation standard, déplacé ; --service seul, arrêt avant la moindre installation, avec les commandes.
if [ "$AFTER" = service ] && [ "$ADMIN_OK" -eq 1 ] && ! config_presente && [ "${ELPIS_COMPTE_UNIQUE:-0}" != 1 ] && ferme="$(depot_ferme)"; then
    cible="$(cible_install)"
    if [ "$ferme" = "$ROOT" ]; then
        msg="Un compte par service impossible d'ici : le code de $ROOT n'est pas lisible par les comptes des services. Rien n'est installé ; relancez ainsi : chmod -R o+rX $(cite_sh "$ROOT") && cd $(cite_sh "$ROOT") && ./install.sh (mêmes options)."
        [ "$DRY_RUN" -eq 1 ] || die "$msg"
        bloquer "$msg"
    elif [ "$MODE_INSTALL" = standard ]; then
        if [ "$DRY_RUN" -eq 0 ]; then vers_dossier_standard
        elif refus="$(refus_cible "$cible")"; then bloquer "Installation standard : $refus ; rien ne serait installé."
        else info "Installation standard : le dépôt serait déplacé de $ROOT vers $cible, puis l'installation continuerait de là."; fi
    else
        msg="Un compte par service impossible d'ici : $ferme n'est pas accessible aux comptes des services, qui ne pourraient pas lire le code. Rien n'est installé ; relancez avec --standard au lieu de --service (mêmes options) : le dépôt est alors déplacé dans $cible. Sinon : ./install.sh --start (sans service), ou ELPIS_COMPTE_UNIQUE=1 ./install.sh (services sous un seul compte)."
        [ "$DRY_RUN" -eq 1 ] || die "$msg"
        bloquer "$msg"
    fi
fi
# Le socle d'abord : l'assistant tourne en Python (--dry-run : avec les autres groupes, dans son plan).
[ "$DRY_RUN" -eq 1 ] || installer_prerequis socle
# Data folder of .env, or the one asked for: checked by ./elpis data-dir before anything is installed (--dry-run), created once the installation is confirmed.
set_data_dir() {
    data_elsewhere || return 0
    DATA_DIR="$(${NEW_DATA_DIR:+$SUDO} bash "$ROOT/elpis" data-dir ${NEW_DATA_DIR:+"$NEW_DATA_DIR" ${1:-}})" || die "Dossier des données refusé (voir ci-dessus) : rien n'est installé$(deplace_ici)."
}
set_data_dir --dry-run

# Commande d'un utilisateur, lancée sous le compte de l'application quand le
# script tourne en root (venv, Chromium, démarrage).
as_app() {
    if [ "$AS_ROOT" -eq 1 ]; then
        runuser -u "$APP_USER" -- env HOME="$APP_HOME" USER="$APP_USER" LOGNAME="$APP_USER" PATH="$PATH" "$@"
    else
        "$@"
    fi
}
# Groupes du compte que ce processus n'a pas encore (ajoutés depuis l'ouverture de la session).
groupes_manquants() {
    local g
    for g in $(id -Gn "$APP_USER"); do id -Gn | tr ' ' '\n' | grep -qxF -- "$g" || echo "$g"; done
}

# =============================================================================
#  1. Les choix : assistant par pages, questions en lignes, ou options seules
# =============================================================================
TUI=0
# Réponses de l'assistant (secrets compris) : dossier temporaire privé (à root seul sous sudo), jamais sous user_db.
ANSWERS_PATH=""

ensure_python3() { have python3; }
preset_json() {
    python3 -c 'import json, sys
keys = ["with_office", "with_caddy", "with_browser",
        "sandbox", "pull_ref", "db_mode", "after"]
print(json.dumps({k: v for k, v in zip(keys, sys.argv[1:]) if v}))' \
        "$WITH_OFFICE" "$WITH_CADDY" "$WITH_BROWSER" \
        "$SANDBOX_MODE" "$PULL_REF" "$DB_MODE" "$AFTER"
}
# Paquets apt absents par groupe, en JSON, pour le résumé de l'assistant (vide avec --skip-system).
apt_json() {
    { [ "$DO_SYSTEM" -eq 1 ] && have dpkg-query; } || return 0
    local g l
    for g in $(apt_groupes $(prerequis_groupes)); do
        while IFS= read -r l; do printf '%s\t%s\n' "$g" "$(prerequis_libelle "$l")"; done < <(prerequis_manquants "$g")
    done | python3 -c 'import json, sys
manquants = {}
for ligne in sys.stdin.read().splitlines():
    g, _, nom = ligne.partition("\t")
    manquants.setdefault(g, []).append(nom)
print(json.dumps({"installer": sys.argv[1] == "1", "manquants": manquants}))' \
        "$([ "$DO_APT" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && echo 1 || echo 0)"
}
run_wizard() {   # run_wizard [--in FICHIER] [--start PAGE] [--banner TEXTE]
    [ -n "$ANSWERS_PATH" ] || ANSWERS_PATH="$(mktemp -d)/install-answers.json" || die "Dossier temporaire indisponible."
    ANSWERS="$ANSWERS_PATH"
    ELPIS_WIZ_ADMIN="$ADMIN_OK" ELPIS_WIZ_OFFLINE="$OFFLINE_DIR" ELPIS_WIZ_OS="$OS_NAME" ELPIS_WIZ_MODE="$MODE_INSTALL" \
    ELPIS_DATA_DIR="$DATA_DIR" ELPIS_WIZ_PRESET="$(preset_json)" ELPIS_WIZ_APT="$(apt_json)" \
    ELPIS_WIZ_CONFIGURE_ARGS="$(python3 -c 'import json, sys; print(json.dumps(sys.argv[1:]))' "${CONFIGURE_ARGS[@]}")" \
        python3 "$ROOT/deploy/wizard.py" install --out "$ANSWERS" "$@"
}
load_answers() {
    eval "$(python3 "$ROOT/deploy/wizard.py" export-sh "$ANSWERS")"
}

# Un compte par service, sous root : ni l'assistant (il lit config.json, que la console écrit) ni config.json pour décider : questions en lignes ; la configuration passe par ./elpis configure, sous le compte de la console.
if [ "$(id -u)" -eq 0 ] && unites_separees && [ "$INTERACTIVE" -eq 1 ] && [ "$PLAIN" -eq 0 ]; then
    PLAIN=1; info "Un compte par service, sous sudo : questions en lignes ; l'assistant de configuration s'ouvre ensuite sous le compte de la console."
fi
if [ "$INTERACTIVE" -eq 1 ] && [ "$PLAIN" -eq 0 ] && ensure_python3; then
    run_wizard
    case $? in
        0) TUI=1; load_answers; DO_CONFIGURE="${DO_CONFIGURE:-1}" ;;
        1) info "Installation annulée : rien n'a été installé$(deplace_ici)."; exit 0 ;;
        *) warn "Assistant indisponible dans ce terminal : questions en lignes." ;;
    esac
fi

# Sandbox proposée : réinstallation, celle en place (image elpis/sandbox ou conteneur elpis-sb-*, comme l'assistant) ; Docker injoignable, build.
sandbox_defaut() {
    local image
    config_presente || { echo build; return; }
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
        echo "  Composants facultatifs — Entrée garde la réponse proposée."
    fi
    # Reinstall: the browser stays as it is, installed or not (its modules in services/browser/, or still in browser-service/ when the code before services/ installed them).
    [ -n "$WITH_BROWSER" ] || WITH_BROWSER="$(ask_yn "Service navigateur (Chromium piloté dans la sandbox : navigation web par l'assistant) ?" \
        "$(config_presente && [ ! -d "$ROOT/services/browser/node_modules" ] && [ ! -d "$ROOT/browser-service/node_modules" ] && echo 0 || echo 1)")"
    if [ -z "$SANDBOX_MODE" ]; then
        SANDBOX_MODE="$(ask_choice "Image sandbox Docker (terminal, exécution de code) :" "$(sandbox_defaut)" \
            "build:construire l'image ici (10 à 20 min, recommandé)" \
            "pull:la tirer d'un registre (image déjà publiée)" \
            "none:pas de sandbox")"
    fi
    if [ "$SANDBOX_MODE" = pull ] && [ -z "$PULL_REF" ]; then
        if [ "$INTERACTIVE" -eq 1 ]; then
            read -r -p "  Image à tirer (REGISTRE/IMAGE:TAG) : " PULL_REF </dev/tty || true  # end of input: empty reference, refused later
        fi
        [ -n "$PULL_REF" ] || die "--sandbox pull : précisez l'image (--pull REGISTRE/IMAGE:TAG ou ELPIS_SANDBOX_PULL_REF)."
    fi
    if [ -z "$DB_MODE" ]; then
        if config_presente; then
            DB_MODE=keep                     # réinstallation : la base ne change pas
        elif [ "$ADMIN_OK" -eq 1 ]; then
            DB_MODE="$(ask_choice "Base de données :" sqlite \
                "sqlite:fichier SQLite (recommandé jusqu'à quelques dizaines d'utilisateurs)" \
                "postgres-local:PostgreSQL sur cette machine (préparé ; paquet postgresql requis)" \
                "external:serveur PostgreSQL existant (questions ensuite)")"
        else
            DB_MODE="$(ask_choice "Base de données :" sqlite \
                "sqlite:fichier SQLite (recommandé jusqu'à quelques dizaines d'utilisateurs)" \
                "external:serveur PostgreSQL existant (questions ensuite)")"
        fi
    fi
    [ -n "$WITH_OFFICE" ] || WITH_OFFICE="$(ask_yn "LibreOffice (aperçus Word, Excel, PowerPoint dans l'éditeur, ~400 Mo) ?" "$(have soffice && echo 1 || echo 0)")"
    if [ "$ADMIN_OK" -eq 1 ]; then
        [ -n "$WITH_CADDY" ]  || WITH_CADDY="$(ask_yn "Caddy (HTTPS devant l'application) ?" 0)"
    else
        WITH_CADDY=0     # sa configuration demande root
    fi
    if [ -z "$DO_CONFIGURE" ]; then
        if config_presente; then
            DO_CONFIGURE="$(ask_yn "Revoir la configuration (./elpis configure) ?" 0)"
        else
            DO_CONFIGURE=1
        fi
    fi
    if [ -z "$AFTER" ]; then
        if [ "$INTERACTIVE" -eq 1 ] && have systemctl && [ "$ADMIN_OK" -eq 1 ]; then
            AFTER="$(ask_choice "Démarrage d'Elpis :" service \
                "service:services systemd (démarrage au boot, recommandé — sudo)" \
                "start:lancer maintenant sans service (./elpis start)" \
                "none:plus tard")"
        else
            AFTER=none
        fi
    fi
fi
# New instance under systemd units: data in /var/lib/elpis, where service install would move them, unless --data-dir.
if [ "$AFTER" = service ] && [ "$ADMIN_OK" -eq 1 ] && ! data_elsewhere && [ ! -e "$ROOT/user_db" ] && ! config_presente; then
    NEW_DATA_DIR=/var/lib/elpis; set_data_dir --dry-run
fi
# Groupes de deploy/prerequis-apt.txt qu'exigent les composants choisis.
GROUPES_APT=(socle)
[ "$SANDBOX_MODE" != none ] && GROUPES_APT+=(sandbox)
[ "$WITH_OFFICE" -eq 1 ] && GROUPES_APT+=(apercus-office)
[ "${#CADDY_ARGS[@]}" -eq 0 ] || [ "$WITH_CADDY" -eq 1 ] || die "Le certificat Caddy demandé ne peut pas être posé ici (droits administrateur requis)."
[ "$WITH_CADDY" -eq 1 ] && GROUPES_APT+=(https)
[ "$DB_MODE" = postgres-local ] && GROUPES_APT+=(postgresql-local)
[ -z "$OFFLINE_DIR" ] && GROUPES_APT+=(construction-hote)

# Prérequis apt du récapitulatif : ce qui sera fait, puis les paquets absents (sur plusieurs lignes s'il le faut).
APT_GROUPES_TXT="$(apt_groupes "${GROUPES_APT[@]}" | paste -sd' ')"
if [ "$DO_SYSTEM" -eq 0 ]; then APT_RECAP="ni vérifiés ni installés (--skip-system)"
elif [ "$DO_APT" -eq 0 ]; then APT_RECAP="vérifiés seulement, --no-apt ($APT_GROUPES_TXT)"
else APT_RECAP="installés par apt-get ($APT_GROUPES_TXT)"; fi
APT_PAQUETS=""
if [ "$DO_SYSTEM" -eq 1 ] && have dpkg-query; then
    APT_PAQUETS="$(printf '    paquets système %s : %s\n' "$([ "$DO_APT" -eq 1 ] && echo "à installer" || echo manquants)" \
        "$(apt_resume "${GROUPES_APT[@]}")" | fold -s -w 78 | sed -e 's/ *$//' -e '2,$s/^/        /')"
fi

yn() { [ "$1" -eq 1 ] && echo oui || echo non; }
cat <<EOF

  Récapitulatif
    dossier           : $ROOT
    droits            : $([ "$AS_ROOT" -eq 1 ] && echo "root (application sous $APP_USER)" || { [ "$ADMIN_OK" -eq 1 ] && echo "sudo$([ "$DRY_RUN" -eq 1 ] && echo " (demandé au départ, pas en --dry-run)")" || echo "aucun"; })
    prérequis apt     : $APT_RECAP
EOF
[ -z "$APT_PAQUETS" ] || printf '%s\n' "$APT_PAQUETS"
cat <<EOF
    Python            : venv/ + requirements.txt
    core (Node.js)    : Node ${NODE_VERSION:-?} dans node/ + $([ -n "$OFFLINE_DIR" ] && echo "bundle du paquet hors ligne" || echo "npm ci, npm run build")
    hôte d'outils     : $([ -n "$OFFLINE_DIR" ] && echo "bundle du paquet hors ligne" || echo "construit sur place (node-pty compilé)")
    navigateur        : $(yn "$WITH_BROWSER")
    sandbox           : $SANDBOX_MODE${PULL_REF:+ ($PULL_REF)}
    base de données   : $([ "$DB_MODE" = keep ] && echo "inchangée" || echo "$DB_MODE")
    LibreOffice       : $(yn "$WITH_OFFICE")
    Caddy (HTTPS)     : $(yn "$WITH_CADDY")
    configuration     : $([ "$TUI" -eq 1 ] && echo "réponses de l'assistant" || yn "$DO_CONFIGURE")
    démarrage         : $AFTER$([ "$AFTER" = service ] && [ "${ELPIS_COMPTE_UNIQUE:-0}" = 1 ] && echo " (un seul compte : ELPIS_COMPTE_UNIQUE=1)")
    source            : ${OFFLINE_DIR:-en ligne}
EOF
echo
ETAPE=0
etape() { ETAPE=$((ETAPE+1)); printf '  %2d. %s\n' "$ETAPE" "$*"; }
# --dry-run hors ligne : pièces du paquet sans lesquelles l'installation réelle s'arrêterait.
dry_paquet_hors_ligne() {
    local manque=() f va="NODE_ASSET_$(uname -m)" nom
    [ -d "$OFFLINE_DIR/wheels" ] || manque+=(wheels/)
    nom="${!va:-}"; nom="${nom%.tar.gz}-sans-npm.tar.gz"
    [ -z "${!va:-}" ] || [ "$("$ROOT/node/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ] \
        || [ -f "$OFFLINE_DIR/node/$nom" ] || manque+=("node/$nom")
    for f in core/main.mjs core/construction.json toolhost/main.mjs toolhost/construction.json web/.vite/manifest.json; do
        [ -f "$OFFLINE_DIR/$f" ] || manque+=("$f")
    done
    [ "${#manque[@]}" -eq 0 ] \
        || bloquer "Paquet hors ligne $OFFLINE_DIR incomplet, absents : ${manque[*]} (paquet d'une autre version ? make_release.sh)."
}

# Installation en services : le groupe docker n'est pas donné au compte de l'application (« service install » le donne à l'unité de l'hôte d'outils, ou au compte unique).
docker_au_compte() { [ "$AFTER" != service ]; }

# --dry-run : chaque étape de l'installation sur cette machine, dans l'ordre, sans rien écrire ni appeler sudo.
plan_dry_run() {
    local src="en ligne" image="" v gardes=()
    [ -n "$OFFLINE_DIR" ] && src="paquet $OFFLINE_DIR"
    echo
    info "--dry-run : ce que ferait l'installation, dans l'ordre$([ "$ASSUME_YES" -eq 1 ] || echo " (choix par défaut et options ; dans un terminal, sans --yes, l'assistant les demanderait)")"
    installer_prerequis "${GROUPES_APT[@]}"
    if [ "$DO_SYSTEM" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && [ "$SANDBOX_MODE" != none ]; then
        if ! docker_au_compte; then
            etape "Docker : service docker démarré (systemd) ; groupe docker donné par « sudo ./elpis service install » (unité de l'hôte d'outils, ou compte unique)"
        elif id -nG "$APP_USER" 2>/dev/null | tr ' ' '\n' | grep -qx docker; then
            etape "Docker : service docker démarré (systemd) ; $APP_USER déjà dans le groupe docker"
        else
            etape "Docker : service docker démarré (systemd) ; $APP_USER ajouté au groupe docker (effectif à sa prochaine connexion)"
        fi
        [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_FACULTATIF+=("service et groupe docker")
    fi
    if [ -x "$VENV/bin/python" ]; then v="venv/ gardé"; else v="venv/ créé par $PYBIN ($("$PYBIN" --version 2>/dev/null || echo "posé par apt"))"; fi
    [ -n "$OFFLINE_DIR" ] || DRY_RESEAU+=(PyPI)
    etape "Python : $v, pip install -r requirements.txt ($([ -n "$OFFLINE_DIR" ] && echo "roues de $OFFLINE_DIR/wheels" || echo PyPI))"
    if [ "$("$ROOT/node/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ]; then
        v="déjà dans node/ (empreinte revérifiée)"
    else
        v="installé dans node/ ($([ -n "$OFFLINE_DIR" ] && echo "$OFFLINE_DIR/node" || echo "archive officielle de nodejs.org, somme SHA-256"))"
        [ -n "$OFFLINE_DIR" ] || DRY_RESEAU+=(nodejs.org)
    fi
    etape "Node.js $NODE_VERSION : $v"
    etape "bundles du core, de l'hôte d'outils et de l'interface ($src) : $([ -f "$ROOT/apps/core/dist/main.mjs" ] && echo "gardés s'ils correspondent aux sources, sinon reconstruits" || echo "construits") $([ -z "$OFFLINE_DIR" ] && echo "(npm ci, npm run build, npm de l'archive retiré ensuite)")"
    if [ -n "$OFFLINE_DIR" ]; then dry_paquet_hors_ligne; else DRY_RESEAU+=("registre npm"); fi
    etape "bubblewrap : sondé ; sans lui, aperçus Office indisponibles$([ "$AS_ROOT" -eq 1 ] || echo " (profil AppArmor posé par sudo s'il est bloqué)")"
    [ "$DATA_DIR" = "$ROOT" ] || etape "dossier des données : $DATA_DIR"
    case "$DB_MODE" in
        keep) etape "base de données : gardée (config.json inchangé, user_db/ en place)" ;;
        sqlite) etape "base de données : SQLite (user_db/app.db, créée au premier démarrage)" ;;
        postgres-local) etape "base de données : PostgreSQL local, service, rôle et base « elpis » (sudo), puis connexion testée"
                        [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIS+=("PostgreSQL local") ;;
        external) etape "base de données : serveur existant, connexion testée avant la suite" ;;
    esac
    if [ "$WITH_BROWSER" -eq 1 ]; then
        etape "navigateur : services/browser, npm ci, bundle du service et headless shell de Chromium (Playwright$([ -n "$OFFLINE_DIR" ] && echo ", depuis $OFFLINE_DIR/browser"))"
        [ -n "$OFFLINE_DIR" ] || DRY_RESEAU+=("CDN de Playwright")
    fi
    if [ "$SANDBOX_MODE" != none ]; then
        image="$("$ROOT/deploy/docker/sandbox/build_offline.sh" --print-image 2>/dev/null)"  # no image name: treated as absent
        if [ -n "$image" ] && docker image inspect "$image" >/dev/null 2>&1; then
            etape "image sandbox $image : déjà présente"
        else
            case "$SANDBOX_MODE" in
                pull) etape "image sandbox $image : tirée de ${PULL_REF:-?}"; DRY_RESEAU+=("registre de ${PULL_REF:-?}") ;;
                *) etape "image sandbox $image : $([ -n "$OFFLINE_DIR" ] && echo "chargée depuis $OFFLINE_DIR/sandbox" || echo "construite (10 à 20 min)")"
                   [ -n "$OFFLINE_DIR" ] || DRY_RESEAU+=("Docker Hub et dépôts Debian (image sandbox)") ;;
            esac
        fi
    fi
    [ "$WITH_OFFICE" -eq 1 ] && etape "LibreOffice : vérifié (aperçus Office)"
    if [ "$WITH_CADDY" -eq 1 ]; then
        etape "Caddy : frontal HTTPS configuré (deploy/caddy/install_caddy.sh, sudo)"
        [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIS+=("Caddy")
    fi
    if [ "$DO_CONFIGURE" = 1 ]; then
        etape "configuration : ./elpis configure --yes${CONFIGURE_ARGS[*]:+ $(args_masques "${CONFIGURE_ARGS[@]}")} (config.json, .env, mcp.json)"
    elif config_presente; then
        etape "configuration : gardée (config.json et .env inchangés ; mcp.json suit la version : relais, familles d'outils)"
    fi
    case "$AFTER" in
        service) etape "démarrage : services systemd (sudo ./elpis service install)"
                 [ "$AS_ROOT" -eq 1 ] || DRY_SUDO_REQUIS+=("services systemd") ;;
        start)   etape "démarrage : ./elpis start" ;;
        *)       etape "démarrage : aucun (./elpis start ou sudo ./elpis service install ensuite)" ;;
    esac
    if config_presente; then
        [ "$DO_CONFIGURE" = 1 ] || gardes+=(config.json)
        [ -e "$ROOT/.env" ] && gardes+=(.env)
        [ -d "$DATA_DIR/user_db" ] && gardes+=("user_db/ (base$([ -f "$DATA_DIR/user_db/app.db" ] && echo " SQLite app.db"), jetons)")
        [ -d "$DATA_DIR/user_sandboxes" ] && gardes+=(user_sandboxes/)
        info "Installation existante, gardés tels quels : $(printf '%s, ' "${gardes[@]}" | sed 's/, $//')$([ -f "$ROOT/mcp.json" ] && echo " ; mcp.json mis à jour (relais, familles d'outils)")."
        [ "$ASSUME_YES" -eq 1 ] \
            || info "Sans --yes, dans un terminal, ./install.sh rouvrirait l'assistant, pré-rempli avec cette configuration, et la réappliquerait (./elpis configure)."
    fi
    [ "${#DRY_RESEAU[@]}" -eq 0 ] || info "Réseau requis : $(printf '%s, ' "${DRY_RESEAU[@]}" | sed 's/, $//')."
}

if [ "$DRY_RUN" -eq 1 ]; then
    plan_dry_run
    if [ "${#DRY_SUDO_REQUIS[@]}" -gt 0 ] || [ "${#DRY_SUDO_FACULTATIF[@]}" -gt 0 ]; then
        info "sudo serait demandé au départ (jamais en --dry-run)${DRY_SUDO_REQUIS[*]:+, indispensable pour : ${DRY_SUDO_REQUIS[*]}}${DRY_SUDO_FACULTATIF[*]:+ ; sans lui, sautés : ${DRY_SUDO_FACULTATIF[*]}}."
        if [ "${#DRY_SUDO_REQUIS[@]}" -gt 0 ] && ! id -nG | tr ' ' '\n' | grep -qxE 'sudo|admin|wheel'; then
            bloquer "Compte $(id -un) hors des groupes sudo, admin et wheel : sudo sera sans doute refusé (sudoers non lu), or il est indispensable pour : ${DRY_SUDO_REQUIS[*]}$([ "${#DRY_SANS[@]}" -eq 0 ] || echo " (ou sans le composant : ${DRY_SANS[*]})")."
        fi
    fi
    echo
    if [ "${#DRY_BLOQUANTS[@]}" -gt 0 ]; then
        warn "--dry-run : l'installation réelle s'arrêterait (${#DRY_BLOQUANTS[@]} raison(s)) ; rien n'a été modifié :"
        for w in "${DRY_BLOQUANTS[@]}"; do warn "  - $w"; done
        exit 1
    fi
    ok "--dry-run : l'installation pourrait aller au bout ; rien n'a été modifié."
    exit 0
fi
# L'assistant a déjà fait confirmer son résumé.
if [ "$TUI" -eq 0 ] && [ "$INTERACTIVE" -eq 1 ] && [ "$(ask_yn "Lancer l'installation ?" 1)" -eq 0 ]; then
    info "Annulé$(deplace_ici)."
    exit 0
fi
set_data_dir
# Écran de suivi : après l'assistant, si sudo ne redemandera pas de mot de passe ; ses étapes, dans l'ordre de la suite.
suivi_debut() {
    [ "$TUI" -eq 1 ] && [ -n "$SUIVI_ACQUIT" ] && [ -n "$SUIVI_CLE" ] || return 0
    [ -z "$SUDO" ] || sudo -n true 2>/dev/null || return 0
    ( umask 077 && printf '%s' "$JOURNAL_INSTALL" > "$SUIVI_ACQUIT/journal" ) 2>/dev/null  # unwritable: the progress screen just lacks the journal path
    SUIVI_STTY="$(stty -g </dev/tty 2>/dev/null)"  # no terminal: sane defaults at restore
    SUIVI=1
    suivi_plan
}
# Plan des étapes selon les choix (annoncé de nouveau après une question qui peut les changer).
suivi_plan() {
    local plan t
    plan=("Paquets système" "Python" "Node.js" "Core et hôte d'outils" "Interface" "Isolation (bubblewrap)" "Base de données")
    [ "$WITH_BROWSER" -eq 1 ] && plan+=("Navigateur")
    case "$SANDBOX_MODE" in build|pull) plan+=("Image de la sandbox") ;; esac
    [ "$WITH_OFFICE" -eq 1 ] && plan+=("LibreOffice")
    [ "$WITH_CADDY" -eq 1 ] && plan+=("Caddy (HTTPS)")
    plan+=("Configuration")
    [ "$AFTER" = none ] || plan+=("Démarrage")
    t="$(printf ' | %s' "${plan[@]}")"
    suivi_repere "Étapes : ${t:3}"
}
suivi_debut
suivi_etape "Paquets système"
installer_prerequis "${GROUPES_APT[@]}"
# Le dépôt revient au compte de l'application — SAUF le contenu des
# sandboxes : chaque /work appartient à l'utilisateur du conteneur (seul
# l'agent y écrit) ; seuls user_sandboxes et chaque dossier de compte, sans
# récursion. Un chown -R ici rendait /work illisible en écriture à l'agent
# jusqu'au redémarrage de son conteneur. Sous des unités à un compte par service : ni les bacs ni les dossiers que les services écrivent (état, sauvegardes), propriétaire seul changé.
chown_depot() {
    local qui="$APP_USER:" etat=() lieux=("$ROOT")
    [ "$DATA_DIR" = "$ROOT" ] || lieux+=("$DATA_DIR"/{user_db,logs,user_skins,user_skills,backups})
    unites_separees && { qui="$APP_USER"; etat=(-o -path "$DATA_DIR/user_db" -o -path "$DATA_DIR/logs" -o -path "$DATA_DIR/user_skins" -o -path "$DATA_DIR/user_skills"
                                                -o -path "$DATA_DIR/backups"); }
    find "${lieux[@]}" \( -path "$DATA_DIR/user_sandboxes" "${etat[@]}" \) -prune -o -exec chown -h "$qui" {} +
    if [ -d "$DATA_DIR/user_sandboxes" ] && [ "${#etat[@]}" -eq 0 ]; then
        chown "$APP_USER": "$DATA_DIR/user_sandboxes"
        find "$DATA_DIR/user_sandboxes" -mindepth 1 -maxdepth 1 -type d -exec chown "$APP_USER": {} +
    fi
}
# En root : le dépôt appartient au compte de l'application (venv, Chromium,
# fichiers de configuration écrits sous ce compte).
[ "$AS_ROOT" -eq 1 ] && chown_depot

# =============================================================================
#  2. Docker — le paquet vient des prérequis apt ; ici, son service et le groupe
# =============================================================================
# Groupe docker effectif à la prochaine connexion seulement : l'image se construit sous sudo, --start passe par « sg docker ».
configurer_docker() {
    have docker || return 0
    if [ -d /run/systemd/system ] && ! $SUDO systemctl enable --now docker >/dev/null 2>&1; then
        note_warn "Service docker non démarré (systemctl status docker) : sandbox indisponible tant qu'il ne tourne pas."
    fi
    if docker_au_compte && [ "$APP_USER" != root ] && ! id -nG "$APP_USER" | tr ' ' '\n' | grep -qx docker; then
        if $SUDO usermod -aG docker "$APP_USER"; then
            note_warn "$APP_USER ajouté au groupe docker : effectif à sa prochaine connexion ; d'ici là, « sg docker -c './elpis start' » (les services systemd et --start l'ont d'office)."
        fi
    fi
}

# =============================================================================
#  3. Environnement Python
# =============================================================================
install_python() {
    if [ ! -x "$VENV/bin/python" ]; then
        info "Création du venv…"
        if ! as_app "$PYBIN" -m venv "$VENV"; then
            local pyv pyp
            pyv="$("$PYBIN" -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null)"  # broken python: shown as ? below
            pyp="$(command -v "$PYBIN")"
            if [ "$AS_ROOT" -eq 1 ] && ! have runuser; then
                die "Échec de création du venv : runuser introuvable (paquet util-linux)."
            elif ! "$PYBIN" -c 'import ensurepip' >/dev/null 2>&1; then
                die "Échec de création du venv : ensurepip manque à ${pyp:-$PYBIN} (Python ${pyv:-?}). Sur Debian/Ubuntu : apt install python${pyv:-3}-venv ; ou PYTHON_BIN=/usr/bin/python3 ./install.sh."
            else
                die "Échec de création du venv avec ${pyp:-$PYBIN} (Python ${pyv:-?}) : voir le message ci-dessus."
            fi
        fi
    fi
    local pip=(as_app "$VENV/bin/python" -m pip)
    local req="$ROOT/requirements.txt"
    if [ -n "$OFFLINE_DIR" ]; then
        [ -d "$OFFLINE_DIR/wheels" ] || die "$OFFLINE_DIR/wheels absent du paquet hors-ligne."
        info "Dépendances Python depuis $OFFLINE_DIR/wheels…"
        "${pip[@]}" install --no-index --find-links "$OFFLINE_DIR/wheels" -r "$req" \
            || die "Échec pip (hors-ligne)."
    else
        "${pip[@]}" install --upgrade pip >/dev/null 2>&1 || true  # old pip is enough for the requirements
        info "Dépendances Python ($(basename "$req"))…"
        "${pip[@]}" install -r "$req" || die "Échec pip."
    fi
    ok "Environnement Python prêt."
}

# Node.js, bundles du core et de l'hôte d'outils, sous le compte de l'application (comme le venv) ; en ligne, une seule archive officielle pour toute l'installation.
install_core() {
    local o=()
    [ -n "$OFFLINE_DIR" ] && o=(--offline "$OFFLINE_DIR")
    if [ -z "$OFFLINE_DIR" ] && [ -z "$ELPIS_NODE_CACHE" ]; then
        ELPIS_NODE_CACHE="$(as_app mktemp -d "$ROOT/.node-cache.XXXXXX")" || ELPIS_NODE_CACHE=""
    fi
    suivi_etape "Node.js"
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" node "${o[@]}" \
        || die "Node.js du core non installé (voir ci-dessus)."
    suivi_etape "Core et hôte d'outils"
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" bundles "${o[@]}" \
        || die "Core ou hôte d'outils non installé (voir ci-dessus)."
    suivi_etape "Interface"
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" web "${o[@]}" \
        || die "Frontend non installé (voir ci-dessus)."
}

# =============================================================================
#  4. Base de données — préparée et TESTÉE avant les étapes longues
# =============================================================================
# Un échec n'est plus un simple avertissement suivi d'un retour discret à
# SQLite : l'installation s'arrête (--yes) ou demande quoi faire.
DB_CONFIGURE_ARGS=(); DB_ERR=""; DB_CHECK_MSG=""
# Mot de passe de la base locale (user_db/.db_password, dossier que les services écrivent) : lu ou créé par deploy/droits.py, sans lien suivi ni chmod/chown par chemin, 48 chiffres hexadécimaux seulement.
db_password() {
    mkdir -p "$DATA_DIR/user_db"
    python3 -I "$ROOT/deploy/droits.py" mdp-base "$DATA_DIR/user_db" .db_password "$APP_USER" --admis elpis-admin
}
as_user() {   # as_user COMPTE COMMANDE… (root : runuser ; sinon sudo -u)
    local u="$1"; shift
    if [ "$(id -u)" -eq 0 ]; then runuser -u "$u" -- "$@"; else $SUDO -u "$u" "$@"; fi
}
provision_postgres() {
    have psql || { DB_ERR="PostgreSQL absent ($(prerequis_commande postgresql))"; return 1; }
    info "PostgreSQL : service, rôle et base « elpis »…"
    $SUDO systemctl enable --now postgresql >/dev/null 2>&1 || { DB_ERR="le service postgresql ne démarre pas"; return 1; }
    local pw
    pw="$(db_password)" && [ "${#pw}" -eq 48 ] && [[ "$pw" != *[!0-9a-f]* ]] \
        || { DB_ERR="mot de passe de user_db/.db_password refusé (voir ci-dessus)"; return 1; }
    # Mot de passe par l'entrée standard (jamais dans la ligne de commande), en variable de psql (:'pw', citée par psql), jamais dans le texte SQL.
    ( cd / && as_user postgres psql -v ON_ERROR_STOP=1 -q -d postgres ) <<SQL || { DB_ERR="création du rôle ou de la base refusée par PostgreSQL"; return 1; }
\set pw $pw
SELECT 'CREATE ROLE elpis LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'elpis')\gexec
ALTER ROLE elpis LOGIN PASSWORD :'pw';
SELECT 'CREATE DATABASE elpis OWNER elpis ENCODING ''UTF8'' TEMPLATE template0'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'elpis')\gexec
SQL
    # unaccent : recherche d'historique insensible aux accents.
    ( cd / && as_user postgres psql -q -d elpis -c "CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public" ) \
        || note_warn "Extension unaccent non créée : recherche sensible aux accents."
    DB_CONFIGURE_ARGS=(--db postgres --db-host 127.0.0.1 --db-port 5432 --db-name elpis --db-user elpis)
    ok "PostgreSQL prêt (base elpis, utilisateur elpis)."
}
db_should_check() {
    case "$DB_MODE" in sqlite|keep|"") return 1 ;; esac
    [ "$TUI" -eq 1 ] && return 0
    [ "$DB_MODE" = postgres-local ] && return 0
    # Serveur existant sans assistant : testable seulement si ses réglages
    # sont donnés après « -- » (sinon configure les demande plus tard).
    printf '%s\n' "${CONFIGURE_ARGS[@]}" | grep -qx -- "--db-host"
}
db_check() {
    local out rc
    # Par ./elpis configure : sous root et des unités à un compte par service, sous le compte de la console (ni le core ni configure.py sous root).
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
db_failure() {   # rend 0 pour réessayer (réglages éventuellement modifiés)
    local msg="$1" choice
    warn "Base de données : $msg"
    if [ "$INTERACTIVE" -eq 0 ]; then
        die "Base de données inutilisable : $msg. Rien n'est configuré sur une base injoignable : corrigez puis relancez, ou choisissez --db sqlite."
    fi
    if [ "$TUI" -eq 1 ]; then
        choice="$(python3 "$ROOT/deploy/wizard.py" ask --title "Elpis — base de données" \
            --question "Base inutilisable : $(_propre "$msg"; printf '%s' "$MSG")" \
            "retry:Réessayer:après correction côté serveur" \
            "edit:Modifier les réglages:retour à la page Base" \
            "sqlite:Passer à SQLite:fichier local, rien à préparer" \
            "abort:Abandonner l'installation")" || choice=abort
    else
        choice="$(ask_choice "Base inutilisable : $msg" retry \
            "retry:réessayer" "sqlite:passer à SQLite" "abort:abandonner l'installation")"
    fi
    case "$choice" in
        retry)  return 0 ;;
        edit)   run_wizard --in "$ANSWERS" --start base --banner "Base de données : $msg" \
                    || die "Installation abandonnée."
                load_answers
                return 0 ;;
        sqlite) DB_MODE=sqlite; DB_CONFIGURE_ARGS=(--db sqlite)
                [ "$TUI" -eq 1 ] && python3 "$ROOT/deploy/wizard.py" set "$ANSWERS" db_mode=sqlite
                return 0 ;;
        *)      die "Installation abandonnée (base de données)." ;;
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
            info "Base de données : test de connexion…"
            if db_check; then ok "Base de données : $DB_CHECK_MSG"; else DB_ERR="$DB_CHECK_MSG"; fi
        fi
        [ -z "$DB_ERR" ] && return 0
        suivi_pause
        db_failure "$DB_ERR"
        suivi_reprise
    done
}

# =============================================================================
#  5 et 6. Navigateur, sandbox, options
# =============================================================================
# Navigateur monté dans les sandboxes (ses bibliothèques sont dans l'image) : hors ligne depuis le paquet, en ligne avec le npm de l'archive officielle, le temps de l'installation.
install_browser() {
    local bs="$ROOT/services/browser" chemin="$ROOT/node/bin:$PATH"
    [ -x "$ROOT/node/bin/node" ] || { note_warn "Node.js du core absent (node/) : service navigateur non installé."; return 0; }
    if [ -n "$OFFLINE_DIR" ]; then
        [ -d "$OFFLINE_DIR/browser" ] || { note_warn "$OFFLINE_DIR/browser absent : navigateur non installé."; return 0; }
        rm -rf "$bs/offline" && cp -a "$OFFLINE_DIR/browser" "$bs/offline"
        [ "$AS_ROOT" -eq 1 ] && chown -R "$APP_USER": "$bs/offline"
        ( cd "$bs" && as_app env PATH="$chemin" ./install_offline.sh ) || note_warn "Installation hors-ligne du navigateur incomplète."
        return 0
    fi
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" navigateur-modules \
        || { note_warn "npm ci a échoué (réseau ?) : navigateur indisponible."; return 0; }
    as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" navigateur \
        || { note_warn "Bundle du service navigateur non construit : navigateur indisponible."; return 0; }
    if as_app env ELPIS_NODE_CACHE="$ELPIS_NODE_CACHE" "$ROOT/deploy/node/installer.sh" navigateur-shell; then ok "Service navigateur prêt."; else note_warn "Installation de Chromium incomplète (réseau ?)."; fi
}

# old_docker DOCKER… : Docker older than 26 isolates the sandboxes from each other less (Debian 12): accepted, reported.
old_docker() {
    local v; v="$("$@" version --format '{{.Server.Version}}' 2>/dev/null)"  # unreachable: no version, nothing to report
    case "${v%%.*}" in ''|*[!0-9]*) ;; *) [ "${v%%.*}" -ge 26 ] || note_warn "Docker $v : sandboxes moins isolées entre elles qu'avec Docker 26 ou plus récent (Debian 13, Ubuntu 24.04)." ;; esac
}

install_sandbox_image() {
    local sb="$ROOT/deploy/docker/sandbox" image archive
    have docker || { note_warn "Docker absent : pas d'image sandbox (terminal et exécution de code indisponibles)."; return 0; }
    image="$("$sb/build_offline.sh" --print-image)"
    local dk=(docker)
    docker info >/dev/null 2>&1 || dk=($SUDO docker)
    old_docker "${dk[@]}"
    if "${dk[@]}" image inspect "$image" >/dev/null 2>&1; then
        ok "Image sandbox $image déjà présente."
        return 0
    fi
    if [ -n "$OFFLINE_DIR" ]; then
        # L'archive de LA version attendue (pas la plus récente du dossier :
        # une ancienne version y serait chargée sous le mauvais nom).
        archive="$OFFLINE_DIR/sandbox/elpis-sandbox-${image##*:}.tar.gz"
        [ -f "$archive" ] || { note_warn "Archive $(basename "$archive") absente de $OFFLINE_DIR/sandbox."; return 0; }
        info "Chargement de l'image sandbox ($archive)…"
        if [ "${dk[0]}" = "docker" ]; then "$sb/load_image.sh" "$archive"; else $SUDO "$sb/load_image.sh" "$archive"; fi \
            || note_warn "Chargement de l'image sandbox échoué."
    elif [ "$SANDBOX_MODE" = pull ]; then
        [ -n "$PULL_REF" ] || die "--pull : précisez l'image (--pull REGISTRE/IMAGE:TAG ou ELPIS_SANDBOX_PULL_REF)."
        # Étiquette explicite d'une AUTRE version (ex. variable restée sur
        # l'ancienne) : ne pas la renommer en version attendue.
        local dernier="${PULL_REF##*/}"
        case "$dernier" in
            *@*) ;;                                      # empreinte : pas d'étiquette à comparer
            *:*) [ "${dernier##*:}" = "${image##*:}" ] \
                     || { note_warn "--pull $PULL_REF : version différente de ${image##*:} attendue, image non étiquetée."; return 0; } ;;
        esac
        info "Téléchargement de l'image sandbox ($PULL_REF)…"
        "${dk[@]}" pull "$PULL_REF" && "${dk[@]}" tag "$PULL_REF" "$image" \
            || note_warn "docker pull a échoué."
    else
        info "Construction de l'image sandbox $image (10 à 20 min)…"
        if [ "${dk[0]}" = "docker" ]; then "$sb/build_offline.sh"; else $SUDO "$sb/build_offline.sh"; fi \
            || note_warn "Construction de l'image sandbox échouée (relancez deploy/docker/sandbox/build_offline.sh)."
    fi
}

install_caddy() {
    # Paquet posé avec les prérequis apt (groupe https) : install_caddy.sh ne fait ici que la configuration.
    have caddy || { [ "${#CADDY_ARGS[@]}" -eq 0 ] || die "Caddy absent : le certificat demandé ne peut pas être posé."; note_warn "Caddy absent : $(prerequis_commande caddy), puis relancez ./install.sh."; return 0; }
    info "Frontal HTTPS Caddy…"
    if [ "${#CADDY_ARGS[@]}" -gt 0 ]; then
        $SUDO "$ROOT/deploy/caddy/install_caddy.sh" "${CADDY_ARGS[@]}" || die "Certificat de Caddy refusé ou installation incomplète (voir ci-dessus)."
    else
        $SUDO "$ROOT/deploy/caddy/install_caddy.sh" || note_warn "Installation de Caddy incomplète."
    fi
}

# Les aperçus Office tournent dans une prison bubblewrap ; la sonde est
# celle de l'application (@elpis/sandbox,
# par le core construit juste avant), comme ./elpis doctor. Ubuntu ≥ 23.10
# réserve les user namespaces aux programmes qui ont un profil AppArmor : avec
# les droits système, on en pose un pour bwrap, seulement s'il est bloqué
# (compromis : docs/configuration/production-mode.md).
bwrap_ok() {
    local node="${ELPIS_NODE:-$ROOT/node/bin/node}"
    [ -x "$node" ] || node="$(command -v node || echo node)"
    as_app env ELPIS_RACINE="$ROOT" "$node" "$ROOT/apps/core/dist/exploitation.mjs" bwrap >/dev/null 2>&1
}

ensure_bwrap() {
    if ! have bwrap; then
        note_warn "bubblewrap absent : aperçus Office indisponibles tant qu'il manque (apt install bubblewrap, puis ./elpis doctor)."
        return 0
    fi
    if bwrap_ok; then ok "bubblewrap utilisable (aperçus Office)."; return 0; fi
    if [ "$DO_SYSTEM" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && have apparmor_parser \
            && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
        printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' '' \
            'profile elpis-bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' \
            '  include if exists <local/elpis-bwrap>' '}' \
            | $SUDO tee /etc/apparmor.d/elpis-bwrap >/dev/null \
            && $SUDO apparmor_parser -r /etc/apparmor.d/elpis-bwrap \
            && bwrap_ok && { ok "bubblewrap autorisé (profil AppArmor elpis-bwrap)."; return 0; }
    fi
    note_warn "bubblewrap bloqué (user namespaces) : aperçus Office indisponibles tant qu'il est bloqué (./elpis doctor)."
}

check_office() {
    if have soffice && have bwrap; then ok "LibreOffice + bubblewrap présents (aperçus Office)."
    else note_warn "LibreOffice/bubblewrap absents : aperçus Office indisponibles."; fi
}

# =============================================================================
# Sans sandbox, ni service docker ni groupe docker (équivalent root) : rien à configurer.
[ "$DO_SYSTEM" -eq 1 ] && [ "$ADMIN_OK" -eq 1 ] && [ "$SANDBOX_MODE" != none ] && configurer_docker
suivi_etape "Python"
install_python
install_core
suivi_etape "Isolation (bubblewrap)"
ensure_bwrap
suivi_etape "Base de données"
setup_database
[ "$WITH_BROWSER" -eq 1 ] && { suivi_etape "Navigateur"; install_browser; }
case "$SANDBOX_MODE" in
    build|pull) suivi_etape "Image de la sandbox"; install_sandbox_image ;;
esac
[ "$WITH_OFFICE" -eq 1 ] && { suivi_etape "LibreOffice"; check_office; }
[ "$WITH_CADDY" -eq 1 ] && { suivi_etape "Caddy (HTTPS)"; install_caddy; }
# Sous des unités à un compte par service, ces dossiers sont aux services (sudo ./elpis service install les pose) : rien n'y est créé ni changé ici.
if ! unites_separees; then
    mkdir -p "$DATA_DIR/user_db/logs" "$DATA_DIR/logs"
    # La racine isole les sandboxes des autres comptes de l'hôte ; déplacées (APP_SANDBOX_DIR), rien n'est recréé à l'ancienne place.
    env_pose APP_SANDBOX_DIR || { mkdir -p "$DATA_DIR/user_sandboxes" && chmod 700 "$DATA_DIR/user_sandboxes"; }
fi
chmod +x "$ROOT/elpis" || warn "chmod +x ./elpis refusé : lancer « bash elpis »."

# =============================================================================
#  7. Configuration et démarrage
# =============================================================================
suivi_etape "Configuration"
if [ "$DO_CONFIGURE" = 1 ]; then
    echo
    if [ "$TUI" -eq 1 ]; then
        info "Configuration (réponses de l'assistant)…"
        # Mot de passe administrateur ni saisi ni généré par l'assistant (réinstallation) : configure peut en créer un et l'écrire sur /dev/tty ; la suite en texte, sans écran qui l'effacerait.
        [ "${ADMIN_MDP_CONNU:-0}" = 1 ] || suivi_texte
        "$ROOT/elpis" configure --answers "$ANSWERS" || note_warn "Configuration incomplète : relancez ./elpis configure."
    else
        info "Configuration (./elpis configure$([ "$INTERACTIVE" -eq 1 ] && echo " : questions et réponses à l'écran seulement, hors du journal"))…"
        # Choix de base d'install.sh d'abord : les options après « -- » priment.
        cfg_args=("${DB_CONFIGURE_ARGS[@]}" "${CONFIGURE_ARGS[@]}")
        # Composants absents : pas de HTTPS à proposer sans Caddy.
        if [ "$WITH_CADDY" -eq 0 ] && ! have caddy; then cfg_args=(--https off "${cfg_args[@]}"); fi
        [ "$INTERACTIVE" -eq 0 ] && cfg_args+=(--yes)
        if [ "$INTERACTIVE" -eq 1 ]; then
            "$ROOT/elpis" configure "${cfg_args[@]}" </dev/tty >/dev/tty 2>&1 || note_warn "Configuration incomplète : relancez ./elpis configure."
        else
            "$ROOT/elpis" configure "${cfg_args[@]}" || note_warn "Configuration incomplète : relancez ./elpis configure."
        fi
    fi
elif [ -f "$ROOT/mcp.json" ]; then
    # Configuration gardée : mcp.json suit tout de même la version (relais, familles d'outils), et les chemins des dossiers passent dans .env, comme ./elpis start.
    as_app "$VENV/bin/python" "$ROOT/deploy/configure.py" --migrer-mcp || note_warn "mcp.json ou chemins de config.json non migrés : ./elpis configure."
fi
# En root : tout ce que les étapes système ont créé revient au compte de
# l'application (base SQLite, jetons, config, journaux), /work exclu.
[ "$AS_ROOT" -eq 1 ] && chown_depot
# Compte des services passé à audit setup et service install : ELPIS_USER s'il est donné, sinon celui des unités en place, sinon celui de l'installation.
COMPTE_SERVICES="${ELPIS_USER:-${COMPTE_UNITES:-$APP_USER}}"
if [ -z "${ELPIS_USER:-}" ] && [ -n "$COMPTE_UNITES" ] && [ "$COMPTE_UNITES" != "$APP_USER" ]; then
    info "Services sous « $COMPTE_UNITES » (unités systemd installées) : compte gardé (ELPIS_USER=nom pour en changer)."
fi
# Journal de sécurité hors du dépôt : dossiers, groupe de lecture rsyslog et clé de signature (droits administrateur) ; service install le met en place lui-même.
if [ "$AFTER" = service ] && config_presente; then
    :
elif [ "$ADMIN_OK" -eq 1 ]; then
    $SUDO env ELPIS_USER="$COMPTE_SERVICES" "$ROOT/elpis" audit setup \
        || note_warn "Journal de sécurité non installé (sudo ./elpis audit setup)."
else
    note_warn "Journal de sécurité : droits administrateur requis (sudo ./elpis audit setup)."
fi

[ "$AFTER" = none ] || suivi_etape "Démarrage"
if config_presente; then
    case "$AFTER" in
        service)
            info "Services systemd…"
            if [ "$ADMIN_OK" -eq 1 ]; then
                $SUDO env ELPIS_USER="$COMPTE_SERVICES" ELPIS_COMPTE_UNIQUE="${ELPIS_COMPTE_UNIQUE:-0}" "$ROOT/elpis" service install \
                    || note_warn "Installation des services échouée (sudo ./elpis service install)."
                # Repli sur un seul compte, quelle qu'en soit la cause (umask, relance après --start) : jamais une fin « verte ».
                grep -qsx 'Environment="ELPIS_COMPTES=repli"' /etc/systemd/system/elpis-main.service \
                    && note_warn "Services sous un seul compte (repli) : le code ou les données ne sont pas accessibles aux comptes des services ; ./elpis doctor dit pourquoi et quoi faire."
            else
                note_warn "Services systemd : droits administrateur requis (sudo ./elpis service install)."
            fi
            ;;
        start)
            # Groupes tout juste ajoutés (docker, clé du journal de sécurité) : « sg » les applique sans reconnexion, le groupe primaire en dernier ; en root, runuser les prend.
            manquants=""
            [ "$AS_ROOT" -eq 1 ] || manquants="$(groupes_manquants)"
            if [ -n "$manquants" ] && have sg; then
                cmd="sg $(cite_sh "$(id -gn)") -c $(cite_sh "$(cite_sh "$ROOT/elpis") start")"
                for g in $manquants; do cmd="sg $(cite_sh "$g") -c $(cite_sh "$cmd")"; done
                sh -c "$cmd" || note_warn "Démarrage incomplet (./elpis status)."
            else
                as_app "$ROOT/elpis" start || note_warn "Démarrage incomplet (./elpis status)."
            fi
            ;;
    esac
else
    [ "$AFTER" != none ] && note_warn "config.json absent : lancez ./elpis configure avant de démarrer."
fi

suivi_bilan
echo
if [ "${#WARNINGS[@]}" -gt 0 ]; then
    warn "Installation terminée avec ${#WARNINGS[@]} avertissement(s) :"
    for w in "${WARNINGS[@]}"; do warn "  - $w"; done
else
    ok "Installation terminée."
fi
host="$(hostname -I 2>/dev/null | awk '{print $1}')"; host="${host:-localhost}"  # no address: localhost
# Adresse d'accès selon config.json : HTTPS (Caddy) ; sinon security.listen
# (même règle que apps/core/src/ecoute.ts : écoute locale → 127.0.0.1).
# unreadable config: loopback is the safe answer
access_mode="$(conf_json 'sec = conf().get("security") or {}
listen = sec.get("listen")
print("https" if (sec.get("https") or {}).get("enabled") else "0.0.0.0"
      if listen is None or str(listen).strip().lower() == "lan" else "127.0.0.1")' 2>/dev/null || echo "127.0.0.1")"
case "$access_mode" in
    https)     access="https://$host/   (administration : https://$host:8443/admin)" ;;
    0.0.0.0)   access="http://$host:8001/   (administration : http://$host:8002/admin)" ;;
    *)         access="http://127.0.0.1:8001/   (administration : http://127.0.0.1:8002/admin)
                  depuis ce serveur seulement (réseau : ./elpis configure --listen lan)" ;;
esac
cat <<EOF

  Dossier       : $ROOT$([ "$DEPLACE" -eq 1 ] && echo "   (dépôt déplacé ici : cd $ROOT)")$([ "$DATA_DIR" = "$ROOT" ] || printf '\n  Données       : %s' "$DATA_DIR")
  Accès         : $access
  Configuration : ./elpis configure        Diagnostic : ./elpis doctor
  Démarrage     : ./elpis start | stop | status | logs
  Au boot       : sudo ./elpis service install
  Journal       : ${JOURNAL_INSTALL:-aucun (refusé, voir ci-dessus)}

EOF
# vLLM ou SGLang : drapeaux de lancement conseillés, les mêmes que ./elpis doctor.
conseils="$(bash "$ROOT/elpis" configure --conseils-moteur 2>/dev/null)"  # no advice: nothing printed
[ -n "$conseils" ] && printf '%s\n\n' "$conseils" | sed 's/^/  /'
# Écran de suivi rendu (étapes et bilan laissés au terminal) avant ce qui s'écrit sur /dev/tty.
suivi_fin
# Mot de passe administrateur généré : à l'écran seulement, jamais au journal.
if [ "$TUI" -eq 1 ] && [ -n "$ANSWERS" ] && [ -f "$ANSWERS" ]; then
    python3 "$ROOT/deploy/wizard.py" final-note "$ANSWERS" > /dev/tty 2>/dev/null || true  # closing note is cosmetic; no terminal is fine
fi
