#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# deploy/node/installer.sh — installe le runtime Node.js (archive officielle sans npm, empreinte figée) dans node/, le bundle du core dans apps/core/dist, celui de l'hôte d'outils dans apps/toolhost/dist, le frontend construit dans apps/frontend/dist et le bundle du service navigateur dans services/browser/dist, sans réseau avec --offline.
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
# shellcheck source=deploy/node/node.env
. "$ROOT/deploy/node/node.env"
# shellcheck source=deploy/node/runtime.sh
. "$ROOT/deploy/node/runtime.sh"
DIST="$ROOT/apps/core/dist"
DIST_HOTE="$ROOT/apps/toolhost/dist"
DIST_WEB="$ROOT/apps/frontend/dist"
DIST_NAV="$ROOT/services/browser/dist"
NETTOYER=()
NPM_CHEMIN=""
# node_modules swap in progress: ANCIEN_DEPUIS (set aside) goes back to ANCIEN_VERS if the swap is interrupted or fails.
ANCIEN_DEPUIS=""; ANCIEN_VERS=""
nettoyer() {
    if [ -n "$ANCIEN_DEPUIS" ] && [ ! -e "$ANCIEN_VERS" ] && [ ! -L "$ANCIEN_VERS" ] && { [ -e "$ANCIEN_DEPUIS" ] || [ -L "$ANCIEN_DEPUIS" ]; }; then mv -T -- "$ANCIEN_DEPUIS" "$ANCIEN_VERS"; fi
    rm -rf "${NETTOYER[@]}"
}
trap nettoyer EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

info() { printf '\033[1;34m[ node  ]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[  ok   ]\033[0m %s\n' "$*"; }
avert() { printf '\033[1;33m[ avert ]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[erreur ]\033[0m %s\n' "$*" >&2; exit 1; }
usage() { die "usage : deploy/node/installer.sh node|core|hote|bundles|web|navigateur|navigateur-modules|navigateur-shell [--offline DOSSIER] [--avec-shell] | npm DOSSIER"; }

ACTION="${1:-}"; shift || true  # no argument: usage() reports it below
OFFLINE=""; DOSSIER_NPM=""; AVEC_SHELL=0
if [ "$ACTION" = npm ]; then DOSSIER_NPM="${1:-}"; [ -n "$DOSSIER_NPM" ] || usage; shift; fi
while [ $# -gt 0 ]; do
    case "$1" in
        --offline) OFFLINE="${2:-}"; [ -n "$OFFLINE" ] || usage; shift ;;
        --avec-shell) AVEC_SHELL=1 ;;
        *) usage ;;
    esac
    shift
done

node_bin() {
    if [ -n "${ELPIS_NODE:-}" ]; then echo "$ELPIS_NODE"
    elif [ -x "$ROOT/node/bin/node" ]; then echo "$ROOT/node/bin/node"
    else command -v node || echo node; fi
}

# Archive officielle de nodejs.org dans le fichier donné (copiée de ELPIS_NODE_CACHE si elle y est déjà), refusée si sa somme diffère de node.env ; ARCHIVE = son nom.
archive_officielle() {
    local va="NODE_ASSET_$(uname -m)" vs="NODE_SHA256_$(uname -m)" cache=""
    ARCHIVE="${!va:-}"
    [ -n "$ARCHIVE" ] && [ -n "${!vs:-}" ] || die "Node.js : architecture $(uname -m) non prise en charge (x86_64, aarch64)."
    [ -n "${ELPIS_NODE_CACHE:-}" ] && [ -d "$ELPIS_NODE_CACHE" ] && cache="$ELPIS_NODE_CACHE/$ARCHIVE"
    if [ -n "$cache" ] && [ -f "$cache" ] && echo "${!vs}  $cache" | sha256sum -c --quiet - >/dev/null 2>&1; then
        cp "$cache" "$1"
        return 0
    fi
    info "Téléchargement de Node.js $NODE_VERSION ($ARCHIVE)…"
    curl -fsSL --retry 3 -o "$1" "https://nodejs.org/dist/v$NODE_VERSION/$ARCHIVE" \
        || die "Téléchargement de Node.js échoué (hors ligne : ./install.sh --offline <paquet>)."
    echo "${!vs}  $1" | sha256sum -c --quiet - >/dev/null 2>&1 || die "Somme SHA-256 de $ARCHIVE invalide : archive refusée."
    if [ -n "$cache" ]; then cp "$1" "$cache"; fi
}

# Runtime du paquet hors ligne, ou archive officielle épurée ; refusé si son empreinte diffère de node.env ; remplacé d'un coup.
installer_node() {
    local vr="NODE_RUNTIME_SHA256_$(uname -m)" attendu tgz neuf nom
    attendu="${!vr:-}"
    [ -n "$attendu" ] || die "Node.js : architecture $(uname -m) non prise en charge (x86_64, aarch64)."
    if [ "$(runtime_empreinte "$ROOT/node" 2>/dev/null)" = "$attendu" ]; then  # no runtime yet: install below
        ok "Node.js $NODE_VERSION déjà en place (node/, sans npm, empreinte vérifiée)."
        return 0
    fi
    tgz="$(mktemp "$ROOT/.node-archive.XXXXXX")"
    neuf="$(mktemp -d "$ROOT/.node-nouveau.XXXXXX")"
    NETTOYER+=("$tgz" "$neuf" "$ROOT/.node-ancien")
    if [ -n "$OFFLINE" ]; then
        nom="$(runtime_archive "$(uname -m)")"
        cp "$OFFLINE/node/$nom" "$tgz" \
            || die "$OFFLINE/node/$nom absent ou illisible : paquet hors ligne d'une autre version ou d'une autre architecture."
        tar -xzf "$tgz" -C "$neuf" --strip-components=1 || die "Archive $nom illisible."
    else
        archive_officielle "$tgz"
        tar -xzf "$tgz" -C "$neuf" --strip-components=1 || die "Archive $ARCHIVE illisible."
        runtime_epurer "$neuf"
    fi
    [ "$(runtime_empreinte "$neuf")" = "$attendu" ] \
        || die "Runtime Node.js refusé : son empreinte diffère de deploy/node/node.env (paquet d'une autre version, ou modifié)."
    [ "$("$neuf/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ] || die "Node.js $NODE_VERSION ne s'exécute pas sur cette machine."
    chmod 755 "$neuf"
    rm -rf "$ROOT/.node-ancien"
    if [ -e "$ROOT/node" ]; then mv "$ROOT/node" "$ROOT/.node-ancien"; fi
    mv "$neuf" "$ROOT/node"
    ok "Node.js $NODE_VERSION installé dans node/ (sans npm, empreinte vérifiée)."
}

# npm de l'archive officielle dans DOSSIER (bin/npm, bin/npx), le temps d'une construction en ligne : jamais dans node/.
installer_npm() {
    local tgz haut
    mkdir -p "$1"
    tgz="$(mktemp "$1/.archive.XXXXXX")"
    NETTOYER+=("$tgz")
    archive_officielle "$tgz"
    haut="${ARCHIVE%.tar.gz}"
    tar -xzf "$tgz" -C "$1" --strip-components=1 "$haut/lib/node_modules/npm" "$haut/bin/npm" "$haut/bin/npx" \
        || die "npm absent de $ARCHIVE."
    ok "npm de Node.js $NODE_VERSION prêt dans $1, le temps de la construction."
}

# bundle_sain DOSSIER NODE : complet (thread des images, codecs WebP compris), mêmes sources que le dépôt et module natif chargé ; MOTIF dit sinon pourquoi.
bundle_sain() {
    local dossier="$1" node="$2" rc=0
    [ -f "$dossier/exploitation.mjs" ] || { MOTIF="exploitation.mjs absent"; return 1; }
    [ -f "$dossier/pixels.mjs" ] && [ -f "$dossier/webp/dec/webp_dec.wasm" ] && [ -f "$dossier/webp/enc/webp_enc.wasm" ] \
        || { MOTIF="thread des images ou codecs WebP absents (pixels.mjs, webp/)"; return 1; }
    MOTIF="$(ELPIS_RACINE="$ROOT" "$node" "$dossier/exploitation.mjs" empreinte 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then MOTIF="autre version que ce dépôt : ${MOTIF:-contrôle interrompu (code $rc)}"; return 1; fi
    MOTIF="$("$node" "$dossier/exploitation.mjs" natif 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then MOTIF="module natif : ${MOTIF:-contrôle interrompu (code $rc)}"; return 1; fi
    return 0
}

# bundle_hote_sain DOSSIER NODE : mêmes sources que le dépôt, node-pty et better-sqlite3 chargés pour cette machine ; MOTIF dit sinon pourquoi ; sous APP_SERVICE=toolhost, comme le service : ni lecture ni création du secret de session.
bundle_hote_sain() {
    local dossier="$1" node="$2" rc=0
    [ -f "$dossier/main.mjs" ] || { MOTIF="main.mjs absent"; return 1; }
    MOTIF="$(APP_SERVICE=toolhost ELPIS_RACINE="$ROOT" "$node" "$dossier/main.mjs" --empreinte 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then MOTIF="autre version que ce dépôt : ${MOTIF:-contrôle interrompu (code $rc)}"; return 1; fi
    MOTIF="$(APP_SERVICE=toolhost timeout 30 "$node" "$dossier/main.mjs" --natif 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then MOTIF="modules natifs : ${MOTIF:-contrôle interrompu (code $rc)}"; return 1; fi
    return 0
}

# bundle_navigateur_sain DOSSIER NODE : bundle du service navigateur présent et construit depuis les sources du dépôt (contrôle sans charger le service) ; MOTIF dit sinon pourquoi.
bundle_navigateur_sain() {
    local dossier="$1" node="$2" rc=0
    [ -f "$dossier/main.mjs" ] && [ -f "$dossier/empreinte.mjs" ] || { MOTIF="main.mjs ou empreinte.mjs absent"; return 1; }
    MOTIF="$(ELPIS_RACINE="$ROOT" "$node" "$dossier/empreinte.mjs" 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then MOTIF="autre version que ce dépôt : ${MOTIF:-contrôle interrompu (code $rc)}"; return 1; fi
    return 0
}

# npm_ci : npm ci dans le dossier courant, repris une fois après un échec passager (réseau coupé en plein téléchargement, ETXTBSY d'un postinstall).
npm_ci() {
    npm ci --no-audit --no-fund && return 0
    avert "npm ci échoué : second essai."
    npm ci --no-audit --no-fund
}

# npm ci once per installation or upgrade (its steps share ELPIS_NODE_CACHE, deleted at the end), with the npm of the official archive, never in node/; NPM_CHEMIN = PATH of the build.
preparer_npm() {
    [ -n "$NPM_CHEMIN" ] && return 0
    local node npm_tmp
    node="$(node_bin)"
    npm_tmp="$(mktemp -d "$ROOT/.node-npm.XXXXXX")"
    NETTOYER+=("$npm_tmp")
    installer_npm "$npm_tmp"
    NPM_CHEMIN="$npm_tmp/bin:$PATH"
    case "$node" in */*) NPM_CHEMIN="$(dirname "$node"):$NPM_CHEMIN" ;; esac
    [ ! -e "${ELPIS_NODE_CACHE:-/nonexistent}/npm-ci" ] || return 0
    ( cd "$ROOT" && PATH="$NPM_CHEMIN" npm_ci ) \
        || die "npm ci échoué deux fois (réseau vers le registre npm ? hors ligne : ./install.sh --offline <paquet>)."
    [ -z "${ELPIS_NODE_CACHE:-}" ] || touch "$ELPIS_NODE_CACHE/npm-ci"
}

# construire LIBELLÉ ARGS… : npm ARGS… à la racine, avec le npm de la construction ; tuée par le système (code 137, le plus souvent faute de mémoire), le dit.
construire() {
    local libelle="$1" rc=0
    shift
    ( cd "$ROOT" && PATH="$NPM_CHEMIN" npm "$@" ) || rc=$?
    [ "$rc" -ne 137 ] || die "$libelle : construction arrêtée par le système, probablement faute de mémoire (prévoir environ 1,5 Go libres, swap compris) ; fermez des applications ou ajoutez du swap, puis relancez."
    return "$rc"
}

# installer_bundle LIBELLÉ DIST DOSSIER_DU_PAQUET CONTRÔLE ESPACE_NPM ANTÉRIEUR : bundle du paquet hors ligne (vérifié), sinon npm ci et construction (`npm run build -w ESPACE`, ou le script ESPACE s'il ne commence pas par @) ; un bundle abîmé est remplacé d'un coup.
installer_bundle() {
    local libelle="$1" dist="$2" paquet="$3" controle="$4" espace="$5" anterieur="$6" node neuf rel
    node="$(node_bin)"
    rel="${dist#"$ROOT"/}"
    if [ -n "$OFFLINE" ]; then
        [ -f "$OFFLINE/$paquet/main.mjs" ] && [ -f "$OFFLINE/$paquet/construction.json" ] \
            || die "$OFFLINE/$paquet absent : paquet hors ligne antérieur $anterieur, refaites-le avec make_release.sh."
        if cmp -s "$OFFLINE/$paquet/construction.json" "$dist/construction.json" && "$controle" "$dist" "$node"; then
            ok "$libelle déjà en place ($rel) : $MOTIF"
            return 0
        fi
        neuf="$dist.construction-$$"
        NETTOYER+=("$neuf" "$dist.ancien-$$")
        rm -rf "$neuf"
        mkdir -p "$(dirname "$dist")"
        cp -a "$OFFLINE/$paquet" "$neuf"
        "$controle" "$neuf" "$node" || die "Bundle du paquet hors ligne ($libelle) refusé ($MOTIF) : prenez le paquet construit pour cette version, sur cette architecture."
        rm -rf "$dist.ancien-$$"
        if [ -e "$dist" ]; then mv "$dist" "$dist.ancien-$$"; fi
        mv "$neuf" "$dist"
        ok "$libelle installé depuis le paquet hors ligne ($rel) : $MOTIF"
        return 0
    fi
    if "$controle" "$dist" "$node"; then
        ok "$libelle déjà construit pour ces sources ($rel) : $MOTIF"
        return 0
    fi
    info "$libelle : npm ci puis construction…"
    preparer_npm
    local construction=(run build -w "$espace")
    case "$espace" in @*) ;; *) construction=(run "$espace") ;; esac
    construire "$libelle" "${construction[@]}" \
        || die "Construction échouée ($libelle) ; l'hôte d'outils compile node-pty : build-essential et python3 requis (deploy/prerequis-apt.txt)."
    "$controle" "$dist" "$node" || die "$libelle construit mais inutilisable ($MOTIF)."
    ok "$libelle construit ($rel) : $MOTIF"
}

# installer_web : frontend construit (apps/frontend/dist) depuis web/ du paquet hors ligne, sinon npm run build -w @elpis/web ; remplacé d'un coup.
installer_web() {
    local neuf
    if [ -n "$OFFLINE" ]; then
        [ -f "$OFFLINE/web/.vite/manifest.json" ] \
            || die "$OFFLINE/web absent : paquet hors ligne antérieur au frontend construit, refaites-le avec make_release.sh."
        neuf="$DIST_WEB.construction-$$"
        NETTOYER+=("$neuf" "$DIST_WEB.ancien-$$")
        rm -rf "$neuf"
        cp -a "$OFFLINE/web" "$neuf"
        if [ -e "$DIST_WEB" ]; then mv "$DIST_WEB" "$DIST_WEB.ancien-$$"; fi
        mv "$neuf" "$DIST_WEB"
        ok "Frontend installé depuis le paquet hors ligne (apps/frontend/dist)."
        return 0
    fi
    info "Frontend : npm ci puis construction (Vite)…"
    preparer_npm
    construire "Frontend" run build -w @elpis/web || die "Construction du frontend échouée."
    [ -f "$DIST_WEB/.vite/manifest.json" ] || die "Frontend construit sans manifeste (apps/frontend/dist/.vite/manifest.json)."
    ok "Frontend construit (apps/frontend/dist)."
}

installer_core() { installer_bundle "Core" "$DIST" core bundle_sain @elpis/core "au core Node"; }
installer_hote() { installer_bundle "Hôte d'outils" "$DIST_HOTE" toolhost bundle_hote_sain @elpis/toolhost "à l'hôte d'outils Node"; }
# Browser service: its build bundles services/browser/node_modules, installed first with their headless shell when absent; offline, browser/dist of the package.
installer_navigateur() {
    if [ ! -d "$ROOT/services/browser/node_modules" ]; then
        AVEC_SHELL=1
        installer_navigateur_modules
    fi
    installer_bundle "Service navigateur" "$DIST_NAV" browser/dist bundle_navigateur_sain build:browser "au service navigateur en TypeScript"
}

# Headless shell of Chromium and ffmpeg expected by the Playwright modules of FOLDER, in the cache of this account: from the offline package, or by Playwright (NAME=VALUE: its environment).
shell_playwright() {
    local bs="$1" node chemin="$PATH" cache="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
    shift
    node="$(node_bin)"
    case "$node" in */*) chemin="$(dirname "$node"):$chemin" ;; esac
    info "Headless shell de Chromium et ffmpeg (Playwright)…"
    ( umask 022
      if [ -n "$OFFLINE" ]; then mkdir -p "$cache" && tar -xzf "$OFFLINE/browser/ms-playwright.tar.gz" -C "$cache"
      else cd "$bs" && env PATH="$chemin" "$@" ./node_modules/.bin/playwright install --only-shell chromium; fi )
}

# Browser service modules: from the offline package or npm ci, in a sibling folder (with --avec-shell, plus the headless shell they expect), then node_modules swapped at once, the old one restored on any failure: Playwright loads from node_modules at run time, so it is never emptied first.
installer_navigateur_modules() {
    local bs="$ROOT/services/browser" tmp node chemin neuf ancien="$ROOT/services/browser/.modules-anciens"
    [ -f "$bs/package-lock.json" ] || die "services/browser/package-lock.json absent."
    neuf="$(mktemp -d "$bs/.modules-neufs.XXXXXX")" || die "Dossier temporaire impossible dans services/browser : modules du service navigateur non installés."
    NETTOYER+=("$neuf")
    if [ -n "$OFFLINE" ]; then
        info "Service navigateur : modules du paquet hors ligne…"
        ( umask 022; tar -xzf "$OFFLINE/browser/node_modules.tar.gz" -C "$neuf" ) \
            || die "Modules du navigateur absents du paquet hors ligne, ou illisibles : node_modules en place inchangé."
    else
        node="$(node_bin)"
        tmp="$(mktemp -d "$ROOT/.node-npm.XXXXXX")" || die "Dossier temporaire impossible dans $ROOT : modules du service navigateur non installés."
        NETTOYER+=("$tmp")
        cp -- "$bs/package.json" "$bs/package-lock.json" "$neuf/" || die "Copie de package.json et du verrou impossible : modules du service navigateur non installés."
        installer_npm "$tmp"
        chemin="$tmp/bin:$PATH"
        case "$node" in */*) chemin="$(dirname "$node"):$chemin" ;; esac
        info "Service navigateur : npm ci…"
        ( umask 022; cd "$neuf" && PATH="$chemin" npm_ci ) \
            || die "npm ci du service navigateur échoué deux fois (réseau ?) : node_modules en place inchangé."
    fi
    [ "$AVEC_SHELL" -eq 0 ] || shell_playwright "$neuf" PLAYWRIGHT_SKIP_BROWSER_GC=1 \
        || die "Installation de Chromium échouée (réseau ?) : node_modules en place inchangé."
    # Leftover of an earlier run: removed, else moved aside; never a permanent failure.
    rm -rf "$ancien" 2>/dev/null || mv -T -- "$ancien" "$(mktemp -u "$bs/.modules-restes.XXXXXX")" || avert "Ancien node_modules ($ancien) non supprimé : à retirer à la main."
    ANCIEN_DEPUIS="$ancien"; ANCIEN_VERS="$bs/node_modules"
    if [ -e "$bs/node_modules" ] || [ -L "$bs/node_modules" ]; then mv -T -- "$bs/node_modules" "$ancien" || die "node_modules en place non déplacé : inchangé."; fi
    mv -T -- "$neuf/node_modules" "$bs/node_modules" || die "Nouveaux modules non mis en place : node_modules d'avant remis."
    ANCIEN_DEPUIS=""
    # Running sandboxes mount the old folder: ELPIS_GARDER_MODULES=1 leaves it to the caller (removed after the restart).
    [ "${ELPIS_GARDER_MODULES:-0}" = 1 ] || rm -rf "$ancien" || avert "Ancien node_modules ($ancien) non supprimé : à retirer à la main."
    ok "Modules du service navigateur installés."
}

# Chromium headless shell (and ffmpeg) expected by the installed Playwright modules.
installer_navigateur_shell() {
    local bs="$ROOT/services/browser"
    [ -x "$bs/node_modules/.bin/playwright" ] || die "services/browser/node_modules/.bin/playwright absent : modules du service navigateur d'abord."
    shell_playwright "$bs" \
        || die "Installation de Chromium échouée (réseau ?) : le navigateur des sandboxes ne démarre pas tant que le headless shell attendu manque (cd services/browser && ./node_modules/.bin/playwright install --only-shell chromium)."
    ok "Headless shell de Chromium prêt."
}

case "$ACTION" in
    node) installer_node ;;
    core) installer_core ;;
    hote) installer_hote ;;
    bundles) installer_core; installer_hote ;;
    web) installer_web ;;
    navigateur) installer_navigateur ;;
    navigateur-modules) installer_navigateur_modules ;;
    navigateur-shell) installer_navigateur_shell ;;
    npm) installer_npm "$DOSSIER_NPM" ;;
    *) usage ;;
esac
