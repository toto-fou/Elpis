#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# deploy/node/installer.sh — installs the Node.js runtime (official archive without npm, pinned fingerprint) in node/, the core bundle in apps/core/dist, the tool host bundle in apps/toolhost/dist, the built frontend in apps/frontend/dist and the browser service bundle in services/browser/dist, without network with --offline.
set -euo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "$0")")/../.." && pwd)"
# shellcheck source=deploy/node/node.env
. "$ROOT/deploy/node/node.env"
# shellcheck source=deploy/node/runtime.sh
. "$ROOT/deploy/node/runtime.sh"
DIST="$ROOT/apps/core/dist"
DIST_TOOLHOST="$ROOT/apps/toolhost/dist"
DIST_WEB="$ROOT/apps/frontend/dist"
DIST_BROWSER="$ROOT/services/browser/dist"
CLEANUP=()
NPM_PATH=""
# node_modules swap in progress: ASIDE (set aside) goes back to ASIDE_ORIGIN if the swap is interrupted or fails.
ASIDE=""; ASIDE_ORIGIN=""
cleanup() {
    if [ -n "$ASIDE" ] && [ ! -e "$ASIDE_ORIGIN" ] && [ ! -L "$ASIDE_ORIGIN" ] && { [ -e "$ASIDE" ] || [ -L "$ASIDE" ]; }; then mv -T -- "$ASIDE" "$ASIDE_ORIGIN"; fi
    rm -rf "${CLEANUP[@]}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

info() { printf '\033[1;34m[ node  ]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[  ok   ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[ warn  ]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[ error ]\033[0m %s\n' "$*" >&2; exit 1; }
usage() { die "usage: deploy/node/installer.sh node|core|toolhost|bundles|web|browser|browser-modules|browser-shell [--offline DIR] [--with-shell] | npm DIR"; }

ACTION="${1:-}"; shift || true  # no argument: usage() reports it below
OFFLINE=""; NPM_DIR=""; WITH_SHELL=0
if [ "$ACTION" = npm ]; then NPM_DIR="${1:-}"; [ -n "$NPM_DIR" ] || usage; shift; fi
while [ $# -gt 0 ]; do
    case "$1" in
        --offline) OFFLINE="${2:-}"; [ -n "$OFFLINE" ] || usage; shift ;;
        --with-shell|--avec-shell) WITH_SHELL=1 ;;
        *) usage ;;
    esac
    shift
done

node_bin() {
    if [ -n "${ELPIS_NODE:-}" ]; then echo "$ELPIS_NODE"
    elif [ -x "$ROOT/node/bin/node" ]; then echo "$ROOT/node/bin/node"
    else command -v node || echo node; fi
}

# Official archive from nodejs.org into the given file (copied from ELPIS_NODE_CACHE if already there), refused if its checksum differs from node.env; ARCHIVE = its name.
official_archive() {
    local va="NODE_ASSET_$(uname -m)" vs="NODE_SHA256_$(uname -m)" cache=""
    ARCHIVE="${!va:-}"
    [ -n "$ARCHIVE" ] && [ -n "${!vs:-}" ] || die "Node.js: architecture $(uname -m) is not supported (x86_64, aarch64)."
    [ -n "${ELPIS_NODE_CACHE:-}" ] && [ -d "$ELPIS_NODE_CACHE" ] && cache="$ELPIS_NODE_CACHE/$ARCHIVE"
    if [ -n "$cache" ] && [ -f "$cache" ] && echo "${!vs}  $cache" | sha256sum -c --quiet - >/dev/null 2>&1; then
        cp "$cache" "$1"
        return 0
    fi
    info "Downloading Node.js $NODE_VERSION ($ARCHIVE)…"
    curl -fsSL --retry 3 -o "$1" "https://nodejs.org/dist/v$NODE_VERSION/$ARCHIVE" \
        || die "Node.js download failed (offline: ./install.sh --offline <package>)."
    echo "${!vs}  $1" | sha256sum -c --quiet - >/dev/null 2>&1 || die "SHA-256 checksum of $ARCHIVE is invalid: archive refused."
    if [ -n "$cache" ]; then cp "$1" "$cache"; fi
}

# Runtime of the offline package, or stripped official archive; refused if its fingerprint differs from node.env; replaced at once.
install_node() {
    local vr="NODE_RUNTIME_SHA256_$(uname -m)" expected tgz fresh name
    expected="${!vr:-}"
    [ -n "$expected" ] || die "Node.js: architecture $(uname -m) is not supported (x86_64, aarch64)."
    if [ "$(runtime_fingerprint "$ROOT/node" 2>/dev/null)" = "$expected" ]; then  # no runtime yet: install below
        ok "Node.js $NODE_VERSION already in place (node/, without npm, fingerprint verified)."
        return 0
    fi
    tgz="$(mktemp "$ROOT/.node-archive.XXXXXX")"
    fresh="$(mktemp -d "$ROOT/.node-nouveau.XXXXXX")"
    CLEANUP+=("$tgz" "$fresh" "$ROOT/.node-ancien")
    if [ -n "$OFFLINE" ]; then
        name="$(runtime_archive "$(uname -m)")"
        cp "$OFFLINE/node/$name" "$tgz" \
            || die "$OFFLINE/node/$name missing or unreadable: offline package of another version or architecture."
        tar -xzf "$tgz" -C "$fresh" --strip-components=1 || die "Archive $name is unreadable."
    else
        official_archive "$tgz"
        tar -xzf "$tgz" -C "$fresh" --strip-components=1 || die "Archive $ARCHIVE is unreadable."
        runtime_strip "$fresh"
    fi
    [ "$(runtime_fingerprint "$fresh")" = "$expected" ] \
        || die "Node.js runtime refused: its fingerprint differs from deploy/node/node.env (package of another version, or modified)."
    [ "$("$fresh/bin/node" -v 2>/dev/null)" = "v$NODE_VERSION" ] || die "Node.js $NODE_VERSION does not run on this machine."
    chmod 755 "$fresh"
    rm -rf "$ROOT/.node-ancien"
    if [ -e "$ROOT/node" ]; then mv "$ROOT/node" "$ROOT/.node-ancien"; fi
    mv "$fresh" "$ROOT/node"
    ok "Node.js $NODE_VERSION installed in node/ (without npm, fingerprint verified)."
}

# npm of the official archive in DIR (bin/npm, bin/npx), for the duration of an online build: never in node/.
install_npm() {
    local tgz top
    mkdir -p "$1"
    tgz="$(mktemp "$1/.archive.XXXXXX")"
    CLEANUP+=("$tgz")
    official_archive "$tgz"
    top="${ARCHIVE%.tar.gz}"
    tar -xzf "$tgz" -C "$1" --strip-components=1 "$top/lib/node_modules/npm" "$top/bin/npm" "$top/bin/npx" \
        || die "npm missing from $ARCHIVE."
    ok "npm of Node.js $NODE_VERSION ready in $1, for the duration of the build."
}

# bundle_sound DIR NODE: complete (image thread, WebP codecs included), same sources as the repository and native module loaded; REASON says why not.
bundle_sound() {
    local dir="$1" node="$2" rc=0
    [ -f "$dir/exploitation.mjs" ] || { REASON="exploitation.mjs missing"; return 1; }
    [ -f "$dir/pixels.mjs" ] && [ -f "$dir/webp/dec/webp_dec.wasm" ] && [ -f "$dir/webp/enc/webp_enc.wasm" ] \
        || { REASON="image thread or WebP codecs missing (pixels.mjs, webp/)"; return 1; }
    REASON="$(ELPIS_RACINE="$ROOT" "$node" "$dir/exploitation.mjs" empreinte 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then REASON="another version than this repository: ${REASON:-check interrupted (code $rc)}"; return 1; fi
    REASON="$("$node" "$dir/exploitation.mjs" natif 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then REASON="native module: ${REASON:-check interrupted (code $rc)}"; return 1; fi
    return 0
}

# toolhost_bundle_sound DIR NODE: same sources as the repository, node-pty and better-sqlite3 loaded for this machine; REASON says why not; under APP_SERVICE=toolhost, like the service: no reading or creating of the session secret.
toolhost_bundle_sound() {
    local dir="$1" node="$2" rc=0
    [ -f "$dir/main.mjs" ] || { REASON="main.mjs missing"; return 1; }
    REASON="$(APP_SERVICE=toolhost ELPIS_RACINE="$ROOT" "$node" "$dir/main.mjs" --empreinte 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then REASON="another version than this repository: ${REASON:-check interrupted (code $rc)}"; return 1; fi
    REASON="$(APP_SERVICE=toolhost timeout 30 "$node" "$dir/main.mjs" --natif 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then REASON="native modules: ${REASON:-check interrupted (code $rc)}"; return 1; fi
    return 0
}

# browser_bundle_sound DIR NODE: browser service bundle present and built from the sources of the repository (checked without loading the service); REASON says why not.
browser_bundle_sound() {
    local dir="$1" node="$2" rc=0
    [ -f "$dir/main.mjs" ] && [ -f "$dir/empreinte.mjs" ] || { REASON="main.mjs or empreinte.mjs missing"; return 1; }
    REASON="$(ELPIS_RACINE="$ROOT" "$node" "$dir/empreinte.mjs" 2>&1)" || rc=$?
    if [ "$rc" -ne 0 ]; then REASON="another version than this repository: ${REASON:-check interrupted (code $rc)}"; return 1; fi
    return 0
}

# npm_ci: npm ci in the current folder, tried once more after a passing failure (network cut in the middle of a download, ETXTBSY of a postinstall).
npm_ci() {
    npm ci --no-audit --no-fund && return 0
    warn "npm ci failed: second try."
    npm ci --no-audit --no-fund
}

# npm ci once per installation or upgrade (its steps share ELPIS_NODE_CACHE, deleted at the end), with the npm of the official archive, never in node/; NPM_PATH = PATH of the build.
prepare_npm() {
    [ -n "$NPM_PATH" ] && return 0
    local node npm_tmp
    node="$(node_bin)"
    npm_tmp="$(mktemp -d "$ROOT/.node-npm.XXXXXX")"
    CLEANUP+=("$npm_tmp")
    install_npm "$npm_tmp"
    NPM_PATH="$npm_tmp/bin:$PATH"
    case "$node" in */*) NPM_PATH="$(dirname "$node"):$NPM_PATH" ;; esac
    [ ! -e "${ELPIS_NODE_CACHE:-/nonexistent}/npm-ci" ] || return 0
    ( cd "$ROOT" && PATH="$NPM_PATH" npm_ci ) \
        || die "npm ci failed twice (network to the npm registry? offline: ./install.sh --offline <package>)."
    [ -z "${ELPIS_NODE_CACHE:-}" ] || touch "$ELPIS_NODE_CACHE/npm-ci"
}

# build LABEL ARGS...: npm ARGS... at the root, with the npm of the build; killed by the system (code 137, most often for lack of memory), says so.
build() {
    local label="$1" rc=0
    shift
    ( cd "$ROOT" && PATH="$NPM_PATH" npm "$@" ) || rc=$?
    [ "$rc" -ne 137 ] || die "$label: build stopped by the system, probably for lack of memory (plan for about 1.5 GB free, swap included); close applications or add swap, then rerun."
    return "$rc"
}

# install_bundle LABEL DIST PACKAGE_DIR CHECK NPM_WORKSPACE PRIOR: bundle of the offline package (verified), otherwise npm ci and build (`npm run build -w WORKSPACE`, or the script WORKSPACE if it does not start with @); a damaged bundle is replaced at once.
install_bundle() {
    local label="$1" dist="$2" package="$3" check="$4" workspace="$5" prior="$6" node fresh rel
    node="$(node_bin)"
    rel="${dist#"$ROOT"/}"
    if [ -n "$OFFLINE" ]; then
        [ -f "$OFFLINE/$package/main.mjs" ] && [ -f "$OFFLINE/$package/construction.json" ] \
            || die "$OFFLINE/$package missing: offline package older than $prior, rebuild it with make_release.sh."
        if cmp -s "$OFFLINE/$package/construction.json" "$dist/construction.json" && "$check" "$dist" "$node"; then
            ok "$label already in place ($rel): $REASON"
            return 0
        fi
        fresh="$dist.construction-$$"
        CLEANUP+=("$fresh" "$dist.ancien-$$")
        rm -rf "$fresh"
        mkdir -p "$(dirname "$dist")"
        cp -a "$OFFLINE/$package" "$fresh"
        "$check" "$fresh" "$node" || die "Offline package bundle ($label) refused ($REASON): use the package built for this version, on this architecture."
        rm -rf "$dist.ancien-$$"
        if [ -e "$dist" ]; then mv "$dist" "$dist.ancien-$$"; fi
        mv "$fresh" "$dist"
        ok "$label installed from the offline package ($rel): $REASON"
        return 0
    fi
    if "$check" "$dist" "$node"; then
        ok "$label already built for these sources ($rel): $REASON"
        return 0
    fi
    info "$label: npm ci then build…"
    prepare_npm
    local build_args=(run build -w "$workspace")
    case "$workspace" in @*) ;; *) build_args=(run "$workspace") ;; esac
    build "$label" "${build_args[@]}" \
        || die "Build failed ($label); the tool host compiles node-pty: build-essential and python3 required (deploy/apt-prerequisites.txt)."
    "$check" "$dist" "$node" || die "$label built but unusable ($REASON)."
    ok "$label built ($rel): $REASON"
}

# install_web: built frontend (apps/frontend/dist) from web/ of the offline package, otherwise npm run build -w @elpis/web; replaced at once.
install_web() {
    local fresh
    if [ -n "$OFFLINE" ]; then
        [ -f "$OFFLINE/web/.vite/manifest.json" ] \
            || die "$OFFLINE/web missing: offline package older than the built frontend, rebuild it with make_release.sh."
        fresh="$DIST_WEB.construction-$$"
        CLEANUP+=("$fresh" "$DIST_WEB.ancien-$$")
        rm -rf "$fresh"
        cp -a "$OFFLINE/web" "$fresh"
        if [ -e "$DIST_WEB" ]; then mv "$DIST_WEB" "$DIST_WEB.ancien-$$"; fi
        mv "$fresh" "$DIST_WEB"
        ok "Frontend installed from the offline package (apps/frontend/dist)."
        return 0
    fi
    info "Frontend: npm ci then build (Vite)…"
    prepare_npm
    build "Frontend" run build -w @elpis/web || die "Frontend build failed."
    [ -f "$DIST_WEB/.vite/manifest.json" ] || die "Frontend built without a manifest (apps/frontend/dist/.vite/manifest.json)."
    ok "Frontend built (apps/frontend/dist)."
}

install_core() { install_bundle "Core" "$DIST" core bundle_sound @elpis/core "the Node core"; }
install_toolhost() { install_bundle "Tool host" "$DIST_TOOLHOST" toolhost toolhost_bundle_sound @elpis/toolhost "the Node tool host"; }
# Browser service: its build bundles services/browser/node_modules, installed first with their headless shell when absent; offline, browser/dist of the package.
install_browser() {
    if [ ! -d "$ROOT/services/browser/node_modules" ]; then
        WITH_SHELL=1
        install_browser_modules
    fi
    install_bundle "Browser service" "$DIST_BROWSER" browser/dist browser_bundle_sound build:browser "the TypeScript browser service"
}

# Headless shell of Chromium and ffmpeg expected by the Playwright modules of FOLDER, in the cache of this account: from the offline package, or by Playwright (NAME=VALUE: its environment).
shell_playwright() {
    local bs="$1" node bin_path="$PATH" cache="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
    shift
    node="$(node_bin)"
    case "$node" in */*) bin_path="$(dirname "$node"):$bin_path" ;; esac
    info "Chromium headless shell and ffmpeg (Playwright)…"
    ( umask 022
      if [ -n "$OFFLINE" ]; then mkdir -p "$cache" && tar -xzf "$OFFLINE/browser/ms-playwright.tar.gz" -C "$cache"
      else cd "$bs" && env PATH="$bin_path" "$@" ./node_modules/.bin/playwright install --only-shell chromium; fi )
}

# Browser service modules: from the offline package or npm ci, in a sibling folder (with --with-shell, plus the headless shell they expect), then node_modules swapped at once, the old one restored on any failure: Playwright loads from node_modules at run time, so it is never emptied first.
install_browser_modules() {
    local bs="$ROOT/services/browser" tmp node bin_path fresh aside="$ROOT/services/browser/.modules-anciens"
    [ -f "$bs/package-lock.json" ] || die "services/browser/package-lock.json missing."
    fresh="$(mktemp -d "$bs/.modules-neufs.XXXXXX")" || die "Cannot create a temporary folder in services/browser: browser service modules not installed."
    CLEANUP+=("$fresh")
    if [ -n "$OFFLINE" ]; then
        info "Browser service: modules of the offline package…"
        ( umask 022; tar -xzf "$OFFLINE/browser/node_modules.tar.gz" -C "$fresh" ) \
            || die "Browser modules missing from the offline package, or unreadable: node_modules in place unchanged."
    else
        node="$(node_bin)"
        tmp="$(mktemp -d "$ROOT/.node-npm.XXXXXX")" || die "Cannot create a temporary folder in $ROOT: browser service modules not installed."
        CLEANUP+=("$tmp")
        cp -- "$bs/package.json" "$bs/package-lock.json" "$fresh/" || die "Cannot copy package.json and the lock file: browser service modules not installed."
        install_npm "$tmp"
        bin_path="$tmp/bin:$PATH"
        case "$node" in */*) bin_path="$(dirname "$node"):$bin_path" ;; esac
        info "Browser service: npm ci…"
        ( umask 022; cd "$fresh" && PATH="$bin_path" npm_ci ) \
            || die "Browser service npm ci failed twice (network?): node_modules in place unchanged."
    fi
    [ "$WITH_SHELL" -eq 0 ] || shell_playwright "$fresh" PLAYWRIGHT_SKIP_BROWSER_GC=1 \
        || die "Chromium installation failed (network?): node_modules in place unchanged."
    # Leftover of an earlier run: removed, else moved aside; never a permanent failure.
    rm -rf "$aside" 2>/dev/null || mv -T -- "$aside" "$(mktemp -u "$bs/.modules-restes.XXXXXX")" || warn "Old node_modules ($aside) not removed: remove it by hand."
    ASIDE="$aside"; ASIDE_ORIGIN="$bs/node_modules"
    if [ -e "$bs/node_modules" ] || [ -L "$bs/node_modules" ]; then mv -T -- "$bs/node_modules" "$aside" || die "node_modules in place not moved: unchanged."; fi
    mv -T -- "$fresh/node_modules" "$bs/node_modules" || die "New modules not put in place: previous node_modules restored."
    ASIDE=""
    # Running sandboxes mount the old folder: ELPIS_GARDER_MODULES=1 leaves it to the caller (removed after the restart).
    [ "${ELPIS_GARDER_MODULES:-0}" = 1 ] || rm -rf "$aside" || warn "Old node_modules ($aside) not removed: remove it by hand."
    ok "Browser service modules installed."
}

# Chromium headless shell (and ffmpeg) expected by the installed Playwright modules.
install_browser_shell() {
    local bs="$ROOT/services/browser"
    [ -x "$bs/node_modules/.bin/playwright" ] || die "services/browser/node_modules/.bin/playwright missing: browser service modules first."
    shell_playwright "$bs" \
        || die "Chromium installation failed (network?): the sandbox browser does not start until the expected headless shell is there (cd services/browser && ./node_modules/.bin/playwright install --only-shell chromium)."
    ok "Chromium headless shell ready."
}

case "$ACTION" in
    node) install_node ;;
    core) install_core ;;
    toolhost) install_toolhost ;;
    bundles) install_core; install_toolhost ;;
    web) install_web ;;
    # The French words: an ./elpis upgrade of 0.4.18 or earlier finishes on this script; to remove with 0.6.0.
    browser|navigateur) install_browser ;;
    browser-modules|navigateur-modules) install_browser_modules ;;
    browser-shell|navigateur-shell) install_browser_shell ;;
    npm) install_npm "$NPM_DIR" ;;
    *) usage ;;
esac
