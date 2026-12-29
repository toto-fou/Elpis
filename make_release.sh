#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# ==============================================================================
#  make_release.sh — OFFLINE installation package (to attach to a release)
# ==============================================================================
#
#  Run it on a connected machine with the same architecture and the same
#  Python version as the target (the pip wheels depend on them). It produces:
#
#    dist/elpis-offline-<version>-<arch>/
#      wheels/     Python wheels (requirements.txt)
#      node/       Node.js runtime: the official archive (sha256 of
#                  deploy/node/node.env) without npm, npx or corepack, with
#                  a pinned fingerprint too
#      core/       core bundle (apps/core/dist) for this architecture, built
#                  and checked with this Node (native module, /api/health)
#      toolhost/   tool host bundle (apps/toolhost/dist), node-pty compiled
#                  here for this architecture, checked the same way (native
#                  modules, /health, clean shutdown)
#      web/        built frontend (npm run build -w @elpis/web: apps/frontend/dist,
#                  hashed Vite and vendor entries, no CDN), installed into
#                  apps/frontend/dist; the server runs neither npm nor Vite
#      sandbox/    Docker sandbox image (.tar.gz), SOURCES.txt and OFFRE-SOURCES.txt
#                  (GPL: packages, versions, source archives, written offer);
#                  sources/ with --with-sources
#      browser/    service bundle (dist/), npm dependencies, Chromium headless
#                  shell and ffmpeg, mounted into the sandbox (the image carries
#                  their libraries)
#      code/       elpis.tar.gz (archive of the code) and elpis.bundle (git history)
#      apt/        fonts of the Office pages (.deb)
#      upgrade.sh  upgrade of an existing installation (0.3.0 or later)
#      LICENSE, NOTICE, THIRD_PARTY_NOTICES.md, LICENSES/, THIRD_PARTY_LICENSES/   notices of Elpis and its components
#      wheels/LICENCES-PYTHON.txt   wheel licenses (read from their *.dist-info)
#      sbom/       CycloneDX JSON SBOMs: npm (npm sbom), Python (wheels), sandbox image (syft)
#      MANIFEST.txt   (+ MANIFEST.txt.asc with --sign)
#    dist/elpis-offline-<version>-<arch>.tar   (+ .tar.asc with --sign)
#
#  On the target: ./install.sh --offline <extracted folder> (new installation),
#  or bash <extracted folder>/upgrade.sh --dir <Elpis folder> (upgrade)
#  The package is NEVER versioned in the repository (dist/ is ignored). The
#  other OS packages are not in it: they are apt prerequisites
#  (deploy/apt-prerequisites.txt, LAN mirror or OS media), Caddy included.
#
#  Usage:
#    ./make_release.sh [VERSION] [--no-sandbox] [--no-browser]
#                      [--with-sources] [--sign] [--zip]
#
#    --zip           a .zip instead of the .tar
#    --with-sources  downloads the source archives of hadolint, upx and radare2
#                    (GPL/LGPL, sandbox image) into sandbox/sources/. The sources
#                    of the image's Debian packages: apt-get source exists only
#                    on Debian; otherwise https://snapshot.debian.org (versions in
#                    sandbox/SOURCES.txt), see docs/operations/offline-install.md.
#    --sign          detached GPG signature (gpg --detach-sign --armor) of
#                    MANIFEST.txt and of the .tar; key: variable ELPIS_SIGN_KEY
#                    (fingerprint or identifier). Verification:
#                    gpg --verify <file>.asc <file>
# ==============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
# shellcheck source=deploy/node/node.env
. "$ROOT/deploy/node/node.env"
# shellcheck source=deploy/node/runtime.sh
. "$ROOT/deploy/node/runtime.sh"
# shellcheck source=deploy/apt-prerequisites.sh
. "$ROOT/deploy/apt-prerequisites.sh"

info() { printf '\033[1;34m[release]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[  ok   ]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[ error ]\033[0m %s\n' "$*" >&2; exit 1; }

VERSION=""; ZIP=0; WITH_SANDBOX=1; WITH_BROWSER=1; WITH_SOURCES=0; SIGN=0
while [ $# -gt 0 ]; do
    case "$1" in
        --with-agpl)  echo "--with-agpl ignored: the AGPL extras (PyMuPDF, pdf2docx) are no longer shipped." >&2 ;;
        --with-caddy) echo "--with-caddy ignored: Caddy is an apt prerequisite (deploy/apt-prerequisites.txt, https group)." >&2 ;;
        --no-sandbox) WITH_SANDBOX=0 ;;
        --no-browser) WITH_BROWSER=0 ;;
        --with-sources) WITH_SOURCES=1 ;;
        --zip)        ZIP=1 ;;
        --sign)       SIGN=1 ;;
        -h|--help)    sed -n '2,/^set -euo pipefail/p' "$0" | sed '$d' | sed '$d' | sed 's/^# \{0,1\}//'; exit 0 ;;
        [0-9]*)       VERSION="$1" ;;
        *) die "unknown argument: $1 (--help)" ;;
    esac
    shift
done
if [ -z "$VERSION" ]; then
    VERSION="$(sed -n 's/^version *= *"\(.*\)"/\1/p' pyproject.toml | head -1)"
    [ -n "$VERSION" ] || die "Version not found in pyproject.toml: pass it as an argument (e.g. 0.3.1)."
fi
if [ "$SIGN" -eq 1 ]; then
    command -v gpg >/dev/null 2>&1 || die "--sign: gpg is not in PATH."
    [ -n "${ELPIS_SIGN_KEY:-}" ] || die "--sign: set ELPIS_SIGN_KEY (fingerprint or identifier of the GPG signing key)."
    gpg --batch --list-secret-keys "$ELPIS_SIGN_KEY" >/dev/null 2>&1 \
        || die "--sign: no GPG secret key matches ELPIS_SIGN_KEY ($ELPIS_SIGN_KEY)."
fi
ARCH="$(uname -m)"
NAME="elpis-offline-$VERSION-$ARCH"
OUT="$ROOT/dist/$NAME"
[ -e "$OUT" ] && die "$OUT already exists."
[ "$(git -C "$ROOT" rev-parse --is-shallow-repository 2>/dev/null)" = false ] || die "Full git history required: git clone without --depth, or git fetch --unshallow."
mkdir -p "$OUT"/{code,apt,wheels,sandbox}

PY="${PYTHON_BIN:-$ROOT/venv/bin/python}"
[ -x "$PY" ] || PY="$(command -v python3)"

# ── Functions: notices, Python licenses, SBOMs, GPL sources ─────────────────
# GPL of the image: package list, exact source archives of the vendored binaries, written offer (3 years).
sandbox_sources() {
    local sb="$1" image="$2" name license version url file
    {
        echo "Sandbox image $image: components under the GPL or LGPL, and the corresponding source."
        echo
        echo "== Vendored binaries (name | license | version | exact source archive) =="
        "$sb/build_offline.sh" --print-sources
        echo
        echo "== Debian packages of the image (dpkg-query -W: package, version) =="
        echo "Sources: apt-get source <package>=<version> on Debian, or https://snapshot.debian.org"
        if docker image inspect "$image" >/dev/null 2>&1; then
            docker run --rm --entrypoint dpkg-query "$image" -W \
                || echo "(dpkg-query unavailable in the image)"
        else
            echo "(image absent from the Docker daemon: list not produced)"
        fi
    } > "$OUT/sandbox/SOURCES.txt"
    cat > "$OUT/sandbox/OFFRE-SOURCES.txt" <<'OFFER'
Written offer for the corresponding source code

The Elpis sandbox image contains programs under the GPL or LGPL (hadolint, upx,
radare2, and Debian packages listed in SOURCES.txt). For three (3) years from
receipt of this package, anyone holding it may obtain, for no more than the
cost of physically providing it (or free of charge by download), the complete
corresponding source code of these programs, by asking the maintainer:
toto-fou, https://github.com/toto-fou (open an issue on the Elpis repository,
or a private request through GitHub if it should not be public).
SOURCES.txt gives the exact source archive of each vendored binary; with
--with-sources of make_release.sh, these archives are in sources/.
OFFER
    if [ "$WITH_SOURCES" -eq 1 ]; then
        mkdir -p "$OUT/sandbox/sources"
        while IFS='|' read -r name license version url; do
            file="${url##*/}"
            case "$file" in "$name"*) ;; *) file="$name-$file" ;; esac
            info "Source of $name $version ($license)…"
            curl -fsSL --retry 3 -o "$OUT/sandbox/sources/$file" "$url" || die "Source of $name: download failed ($url)."
        done < <("$sb/build_offline.sh" --print-sources)
        ok "GPL sources of the image in sandbox/sources/."
    fi
}

# Notices of Elpis and its components at the package root: the .tar sometimes travels without the sources archive.
copy_notices() {
    cp -a "$ROOT/LICENSE" "$ROOT/NOTICE" "$ROOT/THIRD_PARTY_NOTICES.md" "$OUT/"
    cp -a "$ROOT/LICENSES" "$OUT/LICENSES"
    cp -a "$ROOT/THIRD_PARTY_LICENSES" "$OUT/THIRD_PARTY_LICENSES"
    ok "LICENSE, NOTICE, THIRD_PARTY_NOTICES.md, LICENSES/ and THIRD_PARTY_LICENSES/ copied to the package root."
}

# Licenses and CycloneDX SBOM of the wheels, read from their *.dist-info; cyclonedx-py takes over if installed.
python_licenses() {
    "$PY" -I - "$OUT/wheels" "$OUT/wheels/LICENCES-PYTHON.txt" "$OUT/sbom/python.cdx.json" "$VERSION" <<'PYEOF' \
        || die "Python wheel licenses: reading failed."
# SPDX-License-Identifier: MIT
"""License summary and CycloneDX SBOM of the Python wheels: licpy.py WHEELS TEXT SBOM VERSION."""
import datetime
import email.parser
import hashlib
import json
import pathlib
import re
import sys
import uuid
import zipfile

wheels, text_path, sbom, version = pathlib.Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
LICENSE_FILES = re.compile(r"(^|/)(licen[cs]es?|copying|notice|authors)([-._][^/]*)?$", re.I)
SPDX = re.compile(r"^[A-Za-z0-9.+\-() ]+$")
rule = "=" * 78
blocks, components = [], []
for wheel in sorted(wheels.glob("*.whl")):
    with zipfile.ZipFile(wheel) as z:
        names = z.namelist()
        meta_name = next((n for n in names if re.fullmatch(r"[^/]+\.dist-info/METADATA", n)), None)
        if meta_name is None:
            blocks.append(f"{rule}\n{wheel.name} — METADATA not found\n{rule}\n")
            continue
        meta = email.parser.Parser().parsestr(z.read(meta_name).decode("utf-8", "replace"), headersonly=True)
        name, ver = meta.get("Name", wheel.name), meta.get("Version", "?")
        expression = (meta.get("License-Expression") or "").strip()
        field = (meta.get("License") or "").strip()
        classes = [c.split("::")[-1].strip() for c in meta.get_all("Classifier", []) if c.startswith("License ::")]
        short = expression or (field if field and "\n" not in field and len(field) <= 120 else "") or "; ".join(classes) or "unknown (see the files)"
        folder = meta_name.rsplit("/", 1)[0] + "/"
        files = sorted(n for n in names if n.startswith(folder) and not n.endswith("/") and LICENSE_FILES.search(n[len(folder):]))
        body = []
        for f in files:
            body.append(f"--- {f}\n\n{z.read(f).decode('utf-8', 'replace').strip()}\n")
        if not body and field:
            body.append(f"--- License field of METADATA\n\n{field}\n")
        blocks.append(f"{rule}\n{name} {ver} — {short}\n{rule}\n\n" + ("\n".join(body) or "(no license file in the wheel)\n"))
    component = {
        "type": "library",
        "name": name,
        "version": ver,
        "purl": f"pkg:pypi/{re.sub(r'[-_.]+', '-', name).lower()}@{ver}",
        "hashes": [{"alg": "SHA-256", "content": hashlib.sha256(wheel.read_bytes()).hexdigest()}],
    }
    if expression and SPDX.match(expression):
        component["licenses"] = [{"expression": expression}]
    elif short and not short.startswith("unknown"):
        component["licenses"] = [{"license": {"name": short}}]
    components.append(component)
pathlib.Path(text_path).write_text(
    "Python wheels of the Elpis offline package (wheels/): license information read from the *.dist-info of each wheel.\n"
    "Generated by make_release.sh; do not edit by hand.\n\n" + "\n".join(blocks),
    encoding="utf-8",
)
doc = {
    "bomFormat": "CycloneDX",
    "specVersion": "1.5",
    "serialNumber": f"urn:uuid:{uuid.uuid4()}",
    "version": 1,
    "metadata": {
        "timestamp": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "component": {"type": "application", "name": "elpis-offline-python-wheels", "version": version},
    },
    "components": components,
}
pathlib.Path(sbom).write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
print(f"{len(components)} wheel(s)")
PYEOF
    ok "wheels/LICENCES-PYTHON.txt and sbom/python.cdx.json written."
}

# SBOMs: npm (workspace, without development dependencies), Python (wheels), sandbox image (syft).
package_sbom() {
    mkdir -p "$OUT/sbom"
    ( cd "$ROOT" && PATH="$NODE_TREE/bin:$PATH" npm sbom --sbom-format cyclonedx --omit=dev ) > "$OUT/sbom/npm.cdx.json" \
        || die "npm SBOM (npm sbom) failed."
    ok "sbom/npm.cdx.json."
    python_licenses
    if command -v cyclonedx-py >/dev/null 2>&1 && cyclonedx-py requirements "$req" --of JSON -o "$OUT/sbom/python-requirements.cdx.json" >/dev/null 2>&1; then
        ok "sbom/python-requirements.cdx.json (cyclonedx-py)."
    fi
    if [ "$WITH_SANDBOX" -eq 1 ]; then
        if command -v syft >/dev/null 2>&1; then
            for a in "$OUT"/sandbox/*.tar.gz; do
                [ -e "$a" ] || continue
                syft "docker-archive:$a" -o "cyclonedx-json=$OUT/sbom/sandbox.cdx.json" >/dev/null 2>&1 \
                    && ok "sbom/sandbox.cdx.json (syft)." || info "syft failed on $(basename "$a"): image SBOM skipped."
            done
        else
            info "syft not found: sandbox image SBOM skipped (https://github.com/anchore/syft)."
        fi
    fi
}

# ── 0. Code, upgrade script and fonts: first, so that a refusal comes before the builds ──
# The archive serves a new installation or a folder without git, the history any clone, even a shallow one.
info "Code and upgrade script…"
git -C "$ROOT" archive --format=tar.gz -o "$OUT/code/elpis.tar.gz" HEAD
git -C "$ROOT" bundle create -q "$OUT/code/elpis.bundle" HEAD
cp "$ROOT/deploy/offline/upgrade.sh" "$OUT/upgrade.sh"
# Fonts of the Office pages and their dependencies: the same files on every architecture and supported system.
if command -v apt-get >/dev/null 2>&1; then
    info "Fonts (apt packages)…"
    ( cd "$OUT/apt" && { prerequisite_lines fonts; prerequisite_lines fonts | xargs apt-cache depends --recurse --important | grep '^[a-z]'; } | sort -u | xargs apt-get download ) \
        || die "Fonts not downloaded (apt-get update?)."
else
    info "apt-get missing: fonts not included, the server will take them from its apt mirror."
fi

# ── 1. Python wheels ──────────────────────────────────────────────────────────
req="$ROOT/requirements.txt"
info "Python wheels ($(basename "$req"), $("$PY" -V))…"
"$PY" -m pip download --dest "$OUT/wheels" -r "$req" --only-binary=:all: \
    || "$PY" -m pip download --dest "$OUT/wheels" -r "$req"
"$PY" -m pip download --dest "$OUT/wheels" pip setuptools wheel >/dev/null

# ── 2. Node.js and the core bundle ─────────────────────────────────────────────
# One start of the core bundle with the shipped Node, on a temporary SQLite database: each mode (main, admin) loads its own chunks.
start_core() {
    local node="$1" core="$2" mode="$3" inst port pid rc=0 healthy=0
    inst="$(mktemp -d)"
    echo '{}' > "$inst/config.json"
    port="$("$node" -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')"
    env -i PATH="$PATH" HOME="$inst" APP_MODE="$mode" ELPIS_RACINE="$ROOT" APP_CONFIG_PATH="$inst/config.json" \
        APP_DB_PATH="$inst/app.db" APP_SANDBOX_DIR="$inst/sandboxes" ELPIS_AUDIT_DIR="$inst/audit" \
        ELPIS_AUDIT_KEY_PATH="$inst/audit.key" \
        BIND="127.0.0.1:$port" "$node" "$core/main.mjs" > "$inst/core.log" 2>&1 &
    pid=$!
    for _ in $(seq 1 120); do
        if curl --noproxy '*' -fsS -m 2 -o /dev/null "http://127.0.0.1:$port/api/health" 2>/dev/null; then healthy=1; break; fi  # refused while starting: retried
        kill -0 "$pid" 2>/dev/null || break  # server died: stop waiting
        sleep 0.5
    done
    kill -TERM "$pid" 2>/dev/null || true  # server already gone is fine
    wait "$pid" || rc=$?
    if [ "$healthy" -ne 1 ] || [ "$rc" -ne 0 ]; then
        cat "$inst/core.log" >&2
        rm -rf "$inst"
        die "Core bundle: startup or shutdown failed in $mode mode (/api/health, SIGTERM)."
    fi
    rm -rf "$inst"
}
verify_core() {
    local node="$1" core="$2" mode
    [ -f "$core/pixels.mjs" ] && [ -f "$core/webp/dec/webp_dec.wasm" ] && [ -f "$core/webp/enc/webp_enc.wasm" ] \
        || die "Core bundle: image thread or WebP codecs missing (pixels.mjs, webp/)."
    ELPIS_RACINE="$ROOT" "$node" "$core/exploitation.mjs" empreinte || die "Core bundle: source fingerprint failed."
    "$node" "$core/exploitation.mjs" natif || die "Core bundle: native module check failed."
    for mode in main admin; do start_core "$node" "$core" "$mode"; done
    ok "Core bundle verified with Node $NODE_VERSION (native module, /api/health of the chat and of the console, clean shutdown)."
}
# Same check for the tool host: native modules (node-pty compiled for this architecture), /health, clean shutdown.
verify_toolhost() {
    local node="$1" toolhost="$2" inst port pid rc=0 healthy=0
    ELPIS_RACINE="$ROOT" "$node" "$toolhost/main.mjs" --empreinte || die "Tool host bundle: source fingerprint failed."
    "$node" "$toolhost/main.mjs" --natif || die "Tool host bundle: native modules check failed (node-pty, better-sqlite3)."
    inst="$(mktemp -d)"
    echo '{}' > "$inst/config.json"
    port="$("$node" -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')"
    env -i PATH="$PATH" HOME="$inst" ELPIS_RACINE="$ROOT" TOOLHOST_CONFIG="$inst/absent.json" \
        APP_CONFIG_PATH="$inst/config.json" APP_DB_PATH="$inst/app.db" APP_MCP_MANIFEST="$inst/absent-mcp.json" \
        APP_SANDBOX_DIR="$inst/sb" APP_FILE_HISTORY_DIR="$inst/fh" ELPIS_AUDIT_DIR="$inst/audit" \
        LOCAL_MCP_HOST=127.0.0.1 LOCAL_MCP_PORT="$port" "$node" "$toolhost/main.mjs" > "$inst/toolhost.log" 2>&1 &
    pid=$!
    for _ in $(seq 1 120); do
        if curl --noproxy '*' -fsS -m 2 -o /dev/null "http://127.0.0.1:$port/health" 2>/dev/null; then healthy=1; break; fi  # refused while starting: retried
        kill -0 "$pid" 2>/dev/null || break  # server died: stop waiting
        sleep 0.5
    done
    kill -TERM "$pid" 2>/dev/null || true  # server already gone is fine
    wait "$pid" || rc=$?
    if [ "$healthy" -ne 1 ] || [ "$rc" -ne 0 ]; then
        cat "$inst/toolhost.log" >&2
        rm -rf "$inst"
        die "Tool host bundle: startup or shutdown failed (/health, SIGTERM)."
    fi
    rm -rf "$inst"
    ok "Tool host bundle verified with Node $NODE_VERSION (native modules, /health, clean shutdown)."
}
# The package must match the archived code: the bundle sources (construction.json) must be tracked by git and unmodified.
committed_sources() {
    local bundle="$1" label="$2" sources=()
    mapfile -t sources < <("$NODE_TREE/bin/node" -e 'const c = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf-8")); for (const s of c.sources) console.log(s)' "$bundle/construction.json")
    [ "${#sources[@]}" -gt 0 ] || die "construction.json of the bundle ($label) has no source list."
    { git -C "$ROOT" ls-files --error-unmatch -- "${sources[@]}" >/dev/null 2>&1 && git -C "$ROOT" diff --quiet HEAD -- "${sources[@]}"; } \
        || die "Bundle ($label) built from uncommitted sources (git status apps packages): on the target, the archived code would reject it."
}
na="NODE_ASSET_$ARCH"; ns="NODE_SHA256_$ARCH"
node_asset="${!na:-}"; node_sha="${!ns:-}"
[ -n "$node_asset" ] || die "Node.js: architecture $ARCH not supported."
case "$ARCH" in x86_64) target=linux-x64 ;; *) target=linux-arm64 ;; esac
info "Node.js $NODE_VERSION…"
mkdir -p "$OUT/node"
# Official archive kept outside the package: its npm builds the core, then it is removed from the shipped runtime.
NODE_TMP="$(mktemp -d "$ROOT/dist/.node-official.XXXXXX")"
trap 'rm -rf "$NODE_TMP"' EXIT
curl -fsSL --retry 3 -o "$NODE_TMP/$node_asset" "https://nodejs.org/dist/v$NODE_VERSION/$node_asset"
echo "$node_sha  $NODE_TMP/$node_asset" | sha256sum -c --quiet - || die "Invalid Node.js sha256."
NODE_TREE="$NODE_TMP/${node_asset%.tar.gz}"
mkdir "$NODE_TREE"
tar -xzf "$NODE_TMP/$node_asset" -C "$NODE_TREE" --strip-components=1
info "Core bundle ($target: npm ci, build)…"
( cd "$ROOT" && PATH="$NODE_TREE/bin:$PATH" npm ci --no-audit --no-fund \
    && PATH="$NODE_TREE/bin:$PATH" npm run build -w @elpis/core -- --sortie "$OUT/core" --cible "$target" ) \
    || die "Core build failed."
verify_core "$NODE_TREE/bin/node" "$OUT/core"
committed_sources "$OUT/core" core
info "Tool host bundle ($target: node-pty compiled on this machine)…"
( cd "$ROOT" && PATH="$NODE_TREE/bin:$PATH" npm run build -w @elpis/toolhost -- --sortie "$OUT/toolhost" --cible "$target" ) \
    || die "Tool host build failed (node-pty: build-essential and python3 required)."
verify_toolhost "$NODE_TREE/bin/node" "$OUT/toolhost"
committed_sources "$OUT/toolhost" "tool host"
info "Frontend (Vite: chat and console entries)…"
git -C "$ROOT" diff --quiet HEAD -- apps/frontend package-lock.json \
    || die "Frontend built from uncommitted sources (git status apps/frontend)."
( cd "$ROOT" && PATH="$NODE_TREE/bin:$PATH" npm run build -w @elpis/web ) || die "Frontend build failed."
[ -f "$ROOT/apps/frontend/dist/.vite/manifest.json" ] || die "Frontend built without a manifest."
cp -a "$ROOT/apps/frontend/dist" "$OUT/web"
ok "Frontend built ($(du -sh "$OUT/web" | cut -f1))."

# ── 3. Sandbox image ─────────────────────────────────────────────────────────
if [ "$WITH_SANDBOX" -eq 1 ]; then
    sb="$ROOT/deploy/docker/sandbox"
    image="$("$sb/build_offline.sh" --print-image)"
    archive="$(echo "$image" | tr '/:' '--').tar.gz"
    if docker image inspect "$image" >/dev/null 2>&1; then
        info "Exporting the image $image…"
        docker save "$image" | gzip > "$OUT/sandbox/$archive"
    else
        info "Building the image $image (archive mode)…"
        "$sb/build_offline.sh" --archive
        mv "$sb/$archive" "$OUT/sandbox/"
    fi
    sandbox_sources "$sb" "$image"
fi

# ── 4. Browser service (with the shipped Node.js and the npm of its archive) ──
if [ "$WITH_BROWSER" -eq 1 ]; then
    info "Browser service (npm + Chromium headless shell)…"
    ( cd "$ROOT/services/browser" && PATH="$NODE_TREE/bin:$PATH" ./fetch_offline_deps.sh )
    cp -a "$ROOT/services/browser/offline" "$OUT/browser"
    ELPIS_RACINE="$ROOT" "$NODE_TREE/bin/node" "$OUT/browser/dist/empreinte.mjs" || die "Browser service bundle: source fingerprint failed."
    committed_sources "$OUT/browser/dist" "browser service"
fi

# ── 4 bis. Notices, Python licenses and SBOMs (before npm is removed from the runtime) ──
copy_notices
package_sbom

# ── 5. Shipped Node.js runtime: the official archive without npm, npx or corepack ─
runtime_strip "$NODE_TREE"
vr="NODE_RUNTIME_SHA256_$ARCH"
fingerprint="$(runtime_fingerprint "$NODE_TREE")"
[ "$fingerprint" = "${!vr:-}" ] \
    || die "Node.js runtime without npm: fingerprint $fingerprint differs from $vr in deploy/node/node.env (new Node.js version: check it, then pin it)."
sed '1,/^$/d' "$ROOT/THIRD_PARTY_LICENSES/node-runtime.txt" | cmp -s - "$NODE_TREE/LICENSE" \
    || die "THIRD_PARTY_LICENSES/node-runtime.txt no longer matches the runtime LICENSE: regenerate it (runtime_license of deploy/node/runtime.sh)."
tar -C "$NODE_TMP" --sort=name --owner=0 --group=0 --numeric-owner -cf - "${node_asset%.tar.gz}" \
    | gzip -n -9 > "$OUT/node/$(runtime_archive "$ARCH")"
ok "Node.js runtime $NODE_VERSION without npm, npx or corepack (fingerprint ${fingerprint:0:12})."

# ── Manifest + archive ───────────────────────────────────────────────────────
{
    echo "Elpis — offline package $VERSION ($ARCH)"
    echo "created : $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
    echo "python  : $("$PY" -V 2>&1)"
    echo "node    : $NODE_VERSION, $(runtime_archive "$ARCH") (without npm; runtime fingerprint $fingerprint)"
    echo "core    : $(sed -n 's/.*"empreinte": "\([0-9a-f]*\)".*/\1/p' "$OUT/core/construction.json") (source fingerprint)"
    echo "toolhost: $(sed -n 's/.*"empreinte": "\([0-9a-f]*\)".*/\1/p' "$OUT/toolhost/construction.json") (source fingerprint, $target)"
    echo "web     : $(git -C "$ROOT" rev-parse --short HEAD) (apps/frontend/dist, Vite)"
    [ -f "$OUT/browser/dist/construction.json" ] && echo "browser : $(sed -n 's/.*"empreinte": "\([0-9a-f]*\)".*/\1/p' "$OUT/browser/dist/construction.json") (source fingerprint, browser/dist)"
    echo "sbom    : sbom/ (CycloneDX JSON), Python licenses: wheels/LICENCES-PYTHON.txt"
    echo "sources : $([ "$WITH_SOURCES" -eq 1 ] && echo 'sandbox/sources/ (GPL)' || echo 'sandbox/SOURCES.txt and OFFRE-SOURCES.txt (written offer)')"
    echo
    echo "Installation: ./install.sh --offline <this folder>"
    echo "Upgrade (0.3.0 or later): bash <this folder>/upgrade.sh --dir <Elpis folder>"
    echo
    ( cd "$OUT" && find . -type f ! -path ./MANIFEST.txt -print0 | sort -z | xargs -0 sha256sum )
} > "$OUT/MANIFEST.txt"
sign_file() {
    gpg --batch --yes --local-user "$ELPIS_SIGN_KEY" --detach-sign --armor -o "$1.asc" "$1" || die "GPG signature of $1 failed."
    ok "Signature $(basename "$1").asc (gpg --verify $(basename "$1").asc $(basename "$1"))."
}
[ "$SIGN" -eq 1 ] && sign_file "$OUT/MANIFEST.txt"
if [ "$ZIP" -eq 1 ]; then
    PACKAGE="$NAME.zip"
    ( cd "$ROOT/dist" && "$PY" -I -m zipfile -c "$PACKAGE" "$NAME" )
else
    PACKAGE="$NAME.tar"
    tar -C "$ROOT/dist" -cf "$ROOT/dist/$PACKAGE" "$NAME"
fi
[ "$SIGN" -eq 1 ] && sign_file "$ROOT/dist/$PACKAGE"
ok "Package ready: dist/$PACKAGE ($(du -h "$ROOT/dist/$PACKAGE" | cut -f1))"
