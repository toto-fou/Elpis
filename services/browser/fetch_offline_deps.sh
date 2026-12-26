#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# ============================================================================
#  fetch_offline_deps.sh — Vendors EVERYTHING the browser service needs into
#                          ./offline/, for a fully OFFLINE installation.
# ----------------------------------------------------------------------------
#  Run it ONCE, on a machine WITH internet, of the same architecture as the
#  target, AS the user who will run the services (Playwright stores its browsers
#  in the current user's ~/.cache). The Chromium libraries are in the sandbox
#  image, where the browser runs: no apt package to vendor.
#
#  Produces (in ./offline/):
#    • dist/                 → service bundle (npm run build:browser at the root
#                              of the repository, whose modules are installed if needed)
#    • node_modules.tar.gz   → npm deps (express/playwright/uuid) — pure JS, same arch
#    • ms-playwright.tar.gz   → the Chromium headless shell and ffmpeg, at the
#                               EXACT revisions of the vendored playwright-core
#                               (read from browsers.json — no guessing)
#    • MANIFEST.txt           → versions, sha256, content
#
#  Called by make_release.sh, which makes it browser/ in the offline package;
#  on the target, deploy/node/installer.sh --offline installs it.
#
#  Usage:
#    ./fetch_offline_deps.sh            # npm deps + headless shell + ffmpeg
# ============================================================================
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"          # = services/browser/

# ── colors ──────────────────────────────────────────────────────────────────
if [ -t 1 ]; then C_B=$'\e[1m'; C_G=$'\e[32m'; C_Y=$'\e[33m'; C_R=$'\e[31m'; C_0=$'\e[0m'
else C_B=; C_G=; C_Y=; C_R=; C_0=; fi
info(){ printf '%s[fetch-offline]%s %s\n' "$C_B" "$C_0" "$*"; }
ok(){   printf '%s[ ok ]%s %s\n' "$C_G" "$C_0" "$*"; }
warn(){ printf '%s[warn]%s %s\n' "$C_Y" "$C_0" "$*" >&2; }
die(){  printf '%s[FAIL]%s %s\n' "$C_R" "$C_0" "$*" >&2; exit 1; }

# ── options ─────────────────────────────────────────────────────────────────
while [ $# -gt 0 ]; do
  case "$1" in
    -h|--help) sed -n '2,25p' "$0"; exit 0;;
    *) die "Unknown option: $1 (see --help)";;
  esac
done

OFFLINE="offline"
CACHE="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"

# ── 0. prerequisites ────────────────────────────────────────────────────────
command -v node >/dev/null 2>&1 || die "node is missing (Node.js >= 16 required)."
command -v npm  >/dev/null 2>&1 || die "npm is missing."
command -v tar  >/dev/null 2>&1 || die "tar is missing."
info "node $(node -v) / npm $(npm -v)"
rm -rf "$OFFLINE"; mkdir -p "$OFFLINE"

# ── 1. npm deps (no postinstall: the browsers are handled here) ─────────────
info "Installing the npm deps (npm ci, no browser download)…"
export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
if [ -f package-lock.json ]; then
  npm ci || npm install || die "npm ci/install failed."
else
  npm install || die "npm install failed."
fi
ok "node_modules ready."

# ── 1b. service bundle (build tools of the repository root) ─────────────────
info "Service bundle (npm run build:browser)…"
[ -d ../../node_modules/esbuild ] || ( cd ../.. && npm ci --no-audit --no-fund ) || die "npm ci at the root of the repository failed."
OUTPUT_DIST="$PWD/$OFFLINE/dist"
( cd ../.. && npm run build:browser -- --sortie "$OUTPUT_DIST" ) || die "The service build failed."
[ -f "$OUTPUT_DIST/main.mjs" ] || die "The service bundle is missing from $OFFLINE/dist after the build."
ok "dist/ ready."

# ── 2. find the LOCAL Playwright CLI + read the EXACT revisions ──────────────
PW_CLI=""
for c in node_modules/playwright/cli.js node_modules/playwright-core/cli.js; do
  [ -f "$c" ] && { PW_CLI="$c"; break; }
done
[ -n "$PW_CLI" ] || die "The Playwright CLI is missing after npm install."
PW_VER="$(node -e "process.stdout.write(require('./node_modules/playwright-core/package.json').version)")"
info "Playwright v$PW_VER (CLI: $PW_CLI)"

# vendored builds (names from browsers.json): the Chromium headless shell, and ffmpeg for video.
WANT_JSON=(chromium-headless-shell ffmpeg)

# ── 3. make sure the EXACT builds are in the cache (download if missing) ─────
info "Downloading/checking the Chromium headless shell and ffmpeg through Playwright…"
node "$PW_CLI" install --only-shell chromium || die "playwright install failed (network?)."

# browsers.json → exact cache folders (chromium_headless_shell-1248, ffmpeg-1013, …)
mapfile -t WANT_DIRS < <(node -e '
const j = require("./node_modules/playwright-core/browsers.json");
const want = new Set(process.argv.slice(1));
const out = [];
for (const b of j.browsers) if (want.has(b.name)) out.push(b.name.replace(/-/g,"_") + "-" + b.revision);
console.log([...new Set(out)].join("\n"));
' "${WANT_JSON[@]}")
[ ${#WANT_DIRS[@]} -gt 0 ] || die "No revision resolved from browsers.json."
info "Target builds: ${WANT_DIRS[*]}"

# check that each build is really in the cache
MISSING=0
for d in "${WANT_DIRS[@]}"; do
  if [ -d "$CACHE/$d" ] && [ -f "$CACHE/$d/INSTALLATION_COMPLETE" ]; then
    ok "present: $d"
  else
    warn "MISSING or incomplete in the cache: $CACHE/$d"; MISSING=1
  fi
done
[ "$MISSING" -eq 0 ] || die "Some builds are missing — run again with internet (playwright install)."

# ── 4. node_modules archive (pure JS → portable to the same arch) ───────────
info "node_modules archive → $OFFLINE/node_modules.tar.gz…"
tar czf "$OFFLINE/node_modules.tar.gz" node_modules
ok "node_modules.tar.gz ($(du -h "$OFFLINE/node_modules.tar.gz" | cut -f1))"

# ── 5. browser builds archive (keeps markers/symlinks/executables) ───────────
info "Browser archive → $OFFLINE/ms-playwright.tar.gz…"
tar czf "$OFFLINE/ms-playwright.tar.gz" -C "$CACHE" "${WANT_DIRS[@]}"
ok "ms-playwright.tar.gz ($(du -h "$OFFLINE/ms-playwright.tar.gz" | cut -f1))"

# ── 6. MANIFEST ─────────────────────────────────────────────────────────────
sha(){ command -v sha256sum >/dev/null 2>&1 && sha256sum "$1" | cut -d' ' -f1 || echo "n/a"; }
{
  echo "browser-service — offline bundle"
  echo "generated on     : $(date -u '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo '?')"
  echo "playwright       : v$PW_VER"
  echo "node (build)     : $(node -v)"
  echo "browser          : Chromium headless shell + ffmpeg"
  echo "builds           : ${WANT_DIRS[*]}"
  echo "arch             : $(uname -m)"
  echo ""
  echo "bundle           : source fingerprint $(sed -n 's/.*"empreinte": "\([0-9a-f]*\)".*/\1/p' "$OFFLINE/dist/construction.json")"
  echo ""
  echo "sha256:"
  echo "  dist/main.mjs         $(sha "$OFFLINE/dist/main.mjs")"
  echo "  node_modules.tar.gz   $(sha "$OFFLINE/node_modules.tar.gz")"
  echo "  ms-playwright.tar.gz  $(sha "$OFFLINE/ms-playwright.tar.gz")"
} > "$OFFLINE/MANIFEST.txt"

cat <<EOF

${C_G}✔ Offline bundle ready in $(pwd)/$OFFLINE${C_0}
$(du -sh "$OFFLINE" | cut -f1) in total.
EOF
