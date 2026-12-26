#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# ─────────────────────────────────────────────────────────────────────
#  build_offline.sh — Builds elpis/sandbox:1.8.1 (the 1.7.1 base of this
#  folder, then the browser layer of deploy/docker/sandbox-browser/)
#
#  Two modes:
#    • ONLINE (default, used by ./install.sh): downloads the vendored
#      binaries, then `docker build` with pip on PyPI. The image ends up
#      in the local daemon, no archive is produced.
#    • ARCHIVE (--archive): precompiles the wheels (build_assets/), builds
#      without PyPI, then exports a .tar.gz to load on a machine without
#      network (load_image.sh, or the app on first use).
#
#  Usage
#  -----
#    ./build_offline.sh                Online: image built in the
#                                      local daemon.
#    ./build_offline.sh --archive      Archive mode → produces the .tar.gz.
#    ./build_offline.sh --archive --load
#                                      Archive + immediate `docker load`.
#    ./build_offline.sh --load-only    Skips the build, loads only the
#                                      existing .tar.gz.
#    ./build_offline.sh --print-image  Prints the image tag and exits.
#    ./build_offline.sh --print-sources  Lists name|license|version|source URL of
#                                      the image's GPL binaries and exits.
#    ./build_offline.sh --help   (-h)  Prints this help.
# ─────────────────────────────────────────────────────────────────────
set -euo pipefail

IMAGE="elpis/sandbox:1.8.1"
# Base built by the Dockerfile of this folder; the browser layer (../sandbox-browser) derives from it.
BASE_IMAGE="elpis/sandbox:1.7.1"
ARCHIVE="elpis-sandbox-1.8.1.tar.gz"
# mikefarah's yq version (Go binary, ~5 MB). Bump when a CVE is published.
YQ_VERSION="v4.44.3"
# Vendored DX / DB binaries (static Go/Rust). Bump as needed.
GH_VERSION="2.62.0"           # GitHub CLI — asset gh_${V}_linux_amd64.tar.gz
SHFMT_VERSION="v3.10.0"       # shell formatter (raw binary)
HADOLINT_VERSION="v2.12.0"    # Dockerfile linter (raw binary)
DUCKDB_VERSION="v1.1.3"       # embedded analytical database — CLI (zip)
DELTA_VERSION="0.18.2"        # git diff pager (tar.gz)
# Reverse engineering: radare2 AND upx were REMOVED from Debian bookworm (main),
# so no `apt install`. They are vendored like gh/delta (the build machine has internet).
UPX_VERSION="4.2.4"           # ELF/PE packer/unpacker — static binary
RADARE2_VERSION="5.9.8"       # reverse engineering framework — self-contained .deb (Depends: libc6)
# geckodriver version. MUST follow the bundled Firefox ESR series:
# 0.37.0 is the matching driver for Firefox 140.* (0.36.0 triggered the
# SeleniumLibrary compatibility warning "geckodriver 0.37.0 is recommended").
GECKODRIVER_VERSION="v0.37.0"
# Minimum number of wheels expected (database analysis bundles: sqlglot/
# sqlfluff/sqlparse/alembic/pyodbc/pymssql/duckdb; binary analysis: pefile/
# dnfile/capstone/pyelftools/oletools/yara-python/python-registry; data/dev:
# matplotlib/scipy/pre-commit).
MIN_WHEELS=100

cd "$(dirname "$0")"

# GPL / LGPL binaries of the image: name|license|version|exact source archive (read by make_release.sh).
print_sources() {
    echo "hadolint|GPL-3.0-only|${HADOLINT_VERSION}|https://github.com/hadolint/hadolint/archive/refs/tags/${HADOLINT_VERSION}.tar.gz"
    echo "upx|GPL-2.0-or-later (UPX exception)|${UPX_VERSION}|https://github.com/upx/upx/releases/download/v${UPX_VERSION}/upx-${UPX_VERSION}-src.tar.xz"
    echo "radare2|LGPL-3.0-only (some GPL modules)|${RADARE2_VERSION}|https://github.com/radareorg/radare2/archive/refs/tags/${RADARE2_VERSION}.tar.gz"
}

# ─── CLI parsing ─────────────────────────────────────────────────────
DO_BUILD=1
DO_LOAD=0
DO_ARCHIVE=0

usage() {
    sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        -h|--help)
            usage; exit 0 ;;
        -l|--load)
            DO_LOAD=1; DO_ARCHIVE=1; shift ;;
        --archive|--offline)
            DO_ARCHIVE=1; shift ;;
        --online)
            DO_ARCHIVE=0; shift ;;
        --print-image)
            echo "$IMAGE"; exit 0 ;;
        --print-sources)
            print_sources; exit 0 ;;
        --load-only)
            DO_BUILD=0; DO_LOAD=1; shift ;;
        *)
            echo "✗ unknown option: $1" >&2
            echo "  See: $0 --help" >&2
            exit 2 ;;
    esac
done

# Helper used by --load and --load-only.
load_archive() {
    if [[ ! -f "$ARCHIVE" ]]; then
        echo "✗ Archive $ARCHIVE not found: cannot load." >&2
        echo "  Build it first: $0 (without --load-only)." >&2
        exit 1
    fi
    if ! command -v docker >/dev/null 2>&1; then
        echo "✗ docker is not in PATH: install docker to load the image." >&2
        exit 1
    fi
    echo "═══ Loading the image into the local daemon ═══"
    echo "    Source: $ARCHIVE ($(du -h "$ARCHIVE" | cut -f1))"
    # `docker load` replaces any image with the same tag.
    docker load -i "$ARCHIVE"
    # Confirmation: IMAGE is expected in `docker images`.
    if docker image inspect "$IMAGE" >/dev/null 2>&1; then
        echo "    ✓ $IMAGE is now the active image on this daemon."
    else
        echo "✗ FAILED: $IMAGE does not appear after the load." >&2
        exit 1
    fi
}

# ─── Short circuit for --load-only ───────────────────────────────────
if [[ "$DO_BUILD" -eq 0 ]]; then
    load_archive
    exit 0
fi

mkdir -p build_assets/{firefox,gecko,yq,gh,shfmt,hadolint,duckdb,delta,upx,radare2}

# ─── 1. Firefox ESR ──────────────────────────────────────────────────
echo "═══ 1. Firefox ESR ═══"
if [[ ! -f build_assets/firefox/firefox-esr.tar.bz2 ]]; then
    curl -fL --retry 3 -o build_assets/firefox/firefox-esr.tar.bz2 \
        "https://download.mozilla.org/?product=firefox-esr-latest&os=linux64&lang=en-US"
fi
FFOX_FORMAT=$(file -b build_assets/firefox/firefox-esr.tar.bz2 2>/dev/null | head -c 30)  # display only: empty without the file tool
echo "    ✓ $(du -h build_assets/firefox/firefox-esr.tar.bz2 | cut -f1) ($FFOX_FORMAT)"

# ─── 2. Geckodriver ──────────────────────────────────────────────────
echo "═══ 2. Geckodriver ${GECKODRIVER_VERSION} ═══"
if [[ ! -f build_assets/gecko/geckodriver-linux64.tar.gz ]]; then
    curl -fL --retry 3 -o build_assets/gecko/geckodriver-linux64.tar.gz \
        "https://github.com/mozilla/geckodriver/releases/download/${GECKODRIVER_VERSION}/geckodriver-${GECKODRIVER_VERSION}-linux64.tar.gz"
fi
echo "    ✓ $(du -h build_assets/gecko/geckodriver-linux64.tar.gz | cut -f1)"

# ─── 2b. yq (mikefarah, Go binary) ───────────────────────────────────
echo "═══ 2b. yq $YQ_VERSION ═══"
if [[ ! -f build_assets/yq/yq-linux64 ]]; then
    curl -fL --retry 3 -o build_assets/yq/yq-linux64 \
        "https://github.com/mikefarah/yq/releases/download/${YQ_VERSION}/yq_linux_amd64"
fi
echo "    ✓ $(du -h build_assets/yq/yq-linux64 | cut -f1)"

# ─── 2c. Vendored DX / DB binaries (gh, shfmt, hadolint, duckdb, delta) ─
echo "═══ 2c. DX / DB binaries (gh $GH_VERSION · shfmt $SHFMT_VERSION · hadolint $HADOLINT_VERSION · duckdb $DUCKDB_VERSION · delta $DELTA_VERSION) ═══"

if [[ ! -f build_assets/gh/gh.tar.gz ]]; then
    curl -fL --retry 3 -o build_assets/gh/gh.tar.gz \
        "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_amd64.tar.gz"
fi
if [[ ! -f build_assets/shfmt/shfmt ]]; then
    curl -fL --retry 3 -o build_assets/shfmt/shfmt \
        "https://github.com/mvdan/sh/releases/download/${SHFMT_VERSION}/shfmt_${SHFMT_VERSION}_linux_amd64"
fi
if [[ ! -f build_assets/hadolint/hadolint ]]; then
    curl -fL --retry 3 -o build_assets/hadolint/hadolint \
        "https://github.com/hadolint/hadolint/releases/download/${HADOLINT_VERSION}/hadolint-Linux-x86_64"
fi
if [[ ! -f build_assets/duckdb/duckdb_cli.zip ]]; then
    curl -fL --retry 3 -o build_assets/duckdb/duckdb_cli.zip \
        "https://github.com/duckdb/duckdb/releases/download/${DUCKDB_VERSION}/duckdb_cli-linux-amd64.zip"
fi
if [[ ! -f build_assets/delta/delta.tar.gz ]]; then
    curl -fL --retry 3 -o build_assets/delta/delta.tar.gz \
        "https://github.com/dandavison/delta/releases/download/${DELTA_VERSION}/delta-${DELTA_VERSION}-x86_64-unknown-linux-gnu.tar.gz"
fi
echo "    ✓ gh $(du -h build_assets/gh/gh.tar.gz | cut -f1) · duckdb $(du -h build_assets/duckdb/duckdb_cli.zip | cut -f1) · delta $(du -h build_assets/delta/delta.tar.gz | cut -f1)"

# ─── 2d. Vendored reverse engineering tools (radare2, upx — removed from bookworm/main) ──
echo "═══ 2d. Reverse engineering (radare2 $RADARE2_VERSION · upx $UPX_VERSION) ═══"
# upx: the upstream tar.xz archive holds one static binary; only that binary is extracted.
if [[ ! -f build_assets/upx/upx ]]; then
    curl -fL --retry 3 -o /tmp/upx.tar.xz \
        "https://github.com/upx/upx/releases/download/v${UPX_VERSION}/upx-${UPX_VERSION}-amd64_linux.tar.xz"
    tar -xJf /tmp/upx.tar.xz -C /tmp
    cp "/tmp/upx-${UPX_VERSION}-amd64_linux/upx" build_assets/upx/upx
    chmod +x build_assets/upx/upx
    rm -rf /tmp/upx.tar.xz "/tmp/upx-${UPX_VERSION}-amd64_linux"
fi
# radare2: official self-contained .deb (Depends: libc6 only) → dpkg -i at build time.
if [[ ! -f build_assets/radare2/radare2.deb ]]; then
    curl -fL --retry 3 -o build_assets/radare2/radare2.deb \
        "https://github.com/radareorg/radare2/releases/download/${RADARE2_VERSION}/radare2_${RADARE2_VERSION}_amd64.deb"
fi
echo "    ✓ upx $(du -h build_assets/upx/upx | cut -f1) · radare2 $(du -h build_assets/radare2/radare2.deb | cut -f1)"

# ─── 3. Wheels Python ────────────────────────────────────────────────
echo "═══ 3. Python wheels ═══"

# Start from a CLEAN wheels folder: stale wheels from a previous build could hide a new broken build.
rm -rf build_assets/wheels
mkdir -p build_assets/wheels

cat > build_assets/requirements.txt << 'REQEOF'
# ════════════════════════════════════════════════════════════════════
#  requirements.txt — elpis/sandbox:1.7.1
#  Everything is wheel-able as cp311 / manylinux (built by build_offline.sh).
# ════════════════════════════════════════════════════════════════════

# ─── Robot Framework — core ─────────────────────────────────────────
robotframework>=7.0,<7.3
robotframework-pythonlibcore>=4.4

# ─── RF — Web / UI ──────────────────────────────────────────────────
robotframework-seleniumlibrary>=6.7,<7.0
selenium>=4.21,<5.0
# Browser (Playwright): NOT included by default. `rfbrowser init` has to
# download Node + the Playwright browsers, which does not work air-gapped
# as is. To enable it: uncomment, then add to the Dockerfile
#   RUN rfbrowser init  (connected build machine).
# robotframework-browser>=18.0

# ─── RF — API / HTTP / data ─────────────────────────────────────────
robotframework-requests>=0.9.7
robotframework-jsonlibrary>=0.5

# ─── RF — systems / infra ───────────────────────────────────────────────
robotframework-sshlibrary>=3.8
robotframework-databaselibrary>=2.0
robotframework-archivelibrary>=0.4

# ─── RF — data-driven / utilities / debug ───────────────────────────
robotframework-datadriver>=1.11
robotframework-faker>=5.0
robotframework-retryfailed>=0.2
robotframework-debuglibrary>=2.4

# ─── RF — parallel execution ────────────────────────────────────────
robotframework-pabot>=2.16

# ─── RF — code quality (lint + format) ──────────────────────────────
robotframework-robocop>=5.0,<6.0
robotframework-tidy>=4.0

# ─── HTTP / API ─────────────────────────────────────────────────────
requests>=2.32
urllib3>=2.0
httpx>=0.27
certifi
charset-normalizer
idna

# ─── Data / parsing ─────────────────────────────────────────────────
PyYAML>=6.0
lxml>=5.0
beautifulsoup4>=4.12
jmespath>=1.0
jsonschema>=4.20
openpyxl>=3.1
pandas>=2.2
numpy>=1.26
tabulate>=0.9

# ─── Databases (drivers for DatabaseLibrary) ────────────────────────
psycopg2-binary>=2.9      # PostgreSQL
PyMySQL>=1.1              # MySQL / MariaDB (pure Python)
oracledb>=2.0            # Oracle (thin mode, no native client required)

# ─── SSH / crypto / network ─────────────────────────────────────────
paramiko>=3.4
cryptography>=42.0
scp>=0.15

# ─── Tests / tooling ────────────────────────────────────────────────
pytest>=8.0
pytest-html>=4.1

# ─── Templating / misc ──────────────────────────────────────────────
Jinja2>=3.1
python-dotenv>=1.0
rich>=13.7

# ─── Ansible (run_script with .yml playbooks) ───────────────────────
ansible-core>=2.16

# ─── Build-time ─────────────────────────────────────────────────────
pip
setuptools
wheel

# ─── Data validation & ORM ──────────────────────────────────────────
pydantic>=2.7
SQLAlchemy>=2.0
pymongo>=4.7

# ─── Document & media handling ──────────────────────────────────────
pypdf>=4.2
python-docx>=1.1
Pillow>=10.3

# ─── Documents / media / OCR bundle (PDF · image · docx · ...) ──────
# Advanced PDF reading/extraction/rendering (text, tables, images, pages→PNG).
PyMuPDF>=1.24          # `import fitz` — fast rendering + text/image extraction
pdfplumber>=0.11       # PDF text + table extraction (on pdfminer.six)
pdf2image>=1.17        # PDF → PIL images (uses poppler-utils, already in apt)
pikepdf>=9.0           # PDF transformation/repair (qpdf, added in apt)
reportlab>=4.2         # PDF generation
# Office: PowerPoint, fine xlsx writing, ODF (complements python-docx/openpyxl).
python-pptx>=0.6.23
XlsxWriter>=3.2
odfpy>=1.4
# OCR: text extraction from images / scanned PDFs (tesseract binary in apt).
pytesseract>=0.3.10
# Vision / image processing (headless variant = no GUI dependencies).
opencv-python-headless>=4.9

# ─── Async web & local servers (mocking) ────────────────────────────
aiohttp>=3.9
fastapi>=0.111
uvicorn>=0.30
requests-mock>=1.12

# ─── System utilities & advanced scripting ──────────────────────────
tenacity>=8.3
psutil>=5.9
GitPython>=3.1
watchdog>=4.0

# ─── Developer experience (REPL / HTTP / lint / types) ──────────────
ipython>=8.20
httpie>=3.2
ruff>=0.5
mypy>=1.10
black>=24.4
typer>=0.12
markdown>=3.6
pre-commit>=3.7        # git hooks (lint/format before commit)

# ─── Data / scientific computing ────────────────────────────────────
matplotlib>=3.8        # plotting (gnuplot was the only plot tool available)
scipy>=1.13            # scientific computing (complements numpy)

# ─── Databases — DDL analysis & migration ───────────────────────────
# The pg/mysql/oracle/mongo drivers are already above. Added here:
# SQL Server + schema / DDL ANALYSIS tooling.
pyodbc>=5.1            # ODBC (SQL Server & others) — unixodbc runtime in apt
pymssql>=2.3          # Microsoft SQL Server (bundles FreeTDS)
duckdb>=1.1           # embedded analytical database (py lib; CLI = binary 2c)
sqlglot>=25.0         # parses/transpiles SQL DDL between dialects (schema analysis)
sqlfluff>=3.0         # SQL linter / formatter
sqlparse>=0.5         # non-validating SQL parsing
alembic>=1.13         # schema migrations (with SQLAlchemy already present)

# ─── Windows / PE binary analysis (DLL·EXE) & reverse engineering ────
# Native binaries (radare2, yara, binwalk, upx, objdump) installed through apt.
pefile>=2024.8.26     # PE headers, imports/exports of a DLL/EXE
dnfile>=0.15          # .NET metadata (managed assemblies)
capstone>=5.0         # multi-architecture disassembly engine
pyelftools>=0.31      # ELF complement (Linux binaries)
oletools>=0.60        # OLE/VBA analysis (booby-trapped Office documents)
yara-python>=4.5      # YARA rules from Python (yara binary in apt)
python-registry>=1.3  # reading Windows registry hives — latest PyPI version = 1.3.1


REQEOF

if [[ "$DO_ARCHIVE" -eq 1 ]]; then
    # CRITICAL: pip wheel runs in a Python 3.11 container (= the version of
    # the Debian bookworm-slim image). The FULL `python:3.11` image is used
    # (not -slim): it ships gcc/g++/make to compile the few packages without
    # a prebuilt manylinux wheel. The .whl files produced keep the cp311 tag.
    #
    # IMPORTANT: no `| tail` here. The full pip output is displayed and the
    # exit code of `docker run` is that of `pip wheel`, so `set -e` stops
    # the script if the compilation fails.
    echo "    Downloading and compiling the wheels in Python 3.11 (~4-6 min)…"
    if ! docker run --rm \
            -v "$(pwd)/build_assets/wheels:/wheels" \
            -v "$(pwd)/build_assets/requirements.txt:/req.txt:ro" \
            python:3.11 \
            pip wheel --wheel-dir /wheels -r /req.txt --no-cache-dir
    then
        echo ""
        echo "✗ FAILED: 'pip wheel' could not produce the wheels (see the error above)."
        echo "  Typical cause: a package does not resolve / no compatible wheel."
        echo "  Adjust build_assets/requirements.txt, then rerun this script."
        exit 1
    fi

    # Guard: check that wheels were produced, robotframework's in particular (the first package the Dockerfile installs).
    WHEEL_COUNT=$(find build_assets/wheels -name "*.whl" | wc -l)
    if [[ "$WHEEL_COUNT" -lt "$MIN_WHEELS" ]]; then
        echo "✗ FAILED: only $WHEEL_COUNT wheel(s) produced (expected ≥ $MIN_WHEELS)."
        echo "  The build_assets/wheels folder is incomplete: build interrupted."
        exit 1
    fi
    if ! ls build_assets/wheels/robotframework-*.whl >/dev/null 2>&1; then
        echo "✗ FAILED: no 'robotframework-*.whl' wheel in build_assets/wheels."
        exit 1
    fi
    echo "    ✓ $WHEEL_COUNT wheels ready (cp311 / linux_x86_64)"
else
    echo "    Online mode: pip will install from PyPI during the docker build."
fi

# ─── 4. Image build ──────────────────────────────────────────────────
echo "═══ 4. Building the image $IMAGE ═══"
echo "    (the build machine has internet: apt-get will run in the Dockerfile)"
if [[ "$DO_ARCHIVE" -eq 0 ]]; then
    docker build --build-arg PIP_ONLINE=1 -t "$BASE_IMAGE" .
    docker build --build-arg BASE="$BASE_IMAGE" -t "$IMAGE" ../sandbox-browser
    echo "✓ Image built in the local daemon: $IMAGE"
    exit 0
fi
docker build --build-arg PIP_ONLINE=0 -t "$BASE_IMAGE" .
docker build --build-arg BASE="$BASE_IMAGE" -t "$IMAGE" ../sandbox-browser

# ─── 5. Export to .tar.gz ────────────────────────────────────────────
echo "═══ 5. Export to .tar.gz ═══"
docker save "$IMAGE" | gzip > "$ARCHIVE"
SIZE=$(du -h "$ARCHIVE" | cut -f1)

cat <<EOF

═════════════════════════════════════════════════════════════════════════
✓ Image built:     $IMAGE
✓ Offline archive: $ARCHIVE ($SIZE)

Next step: copy the archive to the target machine (rsync, USB stick,
offline package from make_release.sh), then load it:
  deploy/docker/sandbox/load_image.sh $ARCHIVE

To replace the local image right away (skipping the copy above):
  $0 --load-only
or in a single call next time:
  $0 --load
═════════════════════════════════════════════════════════════════════════
EOF

# ─── 6. (Optional) Immediate load ───────────────────────────────────
if [[ "$DO_LOAD" -eq 1 ]]; then
    load_archive
fi
