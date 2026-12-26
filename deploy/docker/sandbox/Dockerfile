# ─────────────────────────────────────────────────────────────────────────
#  elpis/sandbox:1.7.1 — Single image for the user containers
#
#  Changes since 1.7.0
#  -------------------
#   * LibreOffice removed: Elpis reads, writes and draws Office files itself.
#
#  Changes vs 1.6.0
#  ----------------
#   * ping without a file capability: the container runs without NET_RAW.
#
#  Changes vs 1.5.0
#  ----------------
#   * First image built with the "fine-grained network" entrypoint:
#     ELPIS_ALLOWLIST_PORTS (allowed TCP ports) and ELPIS_DNS (resolvers)
#     are finally applied (ignored by 1.5.0, see packages/sandbox/src/container.ts).
#
#  Changes vs 1.4.0
#  ----------------
#  Profile "general software engineering + databases + Windows binary
#  analysis". Additions:
#   * Languages/runtimes: Java (default-jdk-headless), Rust (rustc/cargo).
#   * C/C++ toolchain: clang, lld, autoconf, automake, libtool.
#   * Security / secrets: gnupg (gpg), openssl (CLI), age.
#   * VCS / DX: git-lfs, shellcheck (apt) + vendored binaries
#       gh (GitHub CLI), shfmt, hadolint, delta.
#   * Databases:
#       - apt  : unixodbc(+dev), freetds(-bin/-dev)+tdsodbc (SQL Server),
#                default-libmysqlclient-dev (mysqlclient compile at runtime).
#       - bin  : duckdb (embedded analytical database CLI).
#       - pip  : pyodbc, pymssql, duckdb, sqlglot, sqlfluff, sqlparse,
#                alembic (see build_assets/requirements.txt).
#   * Binary analysis / reverse engineering (Windows PE/DLL, ELF, firmware):
#       - apt  : binutils-multiarch, yara, binwalk.
#       - bin  : radare2 (self-contained .deb), upx (static): both
#                removed from bookworm/main, hence vendored (see step 3d).
#       - pip  : pefile, dnfile, capstone, pyelftools, oletools,
#                yara-python, python-registry.
#   * Data / computing: matplotlib, scipy (pip); pre-commit (hooks).
#   * FIX Selenium/Firefox air-gapped: Selenium Manager no longer phones
#     home to github/plausible (ENV SE_OFFLINE + SE_AVOID_STATS) and Firefox
#     cuts all telemetry/updates/remote-settings (distribution/policies.json).
#     Before: `Open Browser` hung/timed out behind a DROP firewall.
#     Measured: default webdriver.Firefox() 12.5 s noisy → 2.5 s clean.
#
#  Changes vs 1.3.0
#  ----------------
#   * FIX Selenium/Firefox: geckodriver 0.36.0 → 0.37.0 (driver matched to
#     Firefox 140 ESR; 0.36 triggered the SeleniumLibrary compatibility warning).
#   * FIX headless: added `xauth`. `xvfb-run` was installed but NOT working
#     without it ("xauth command not found"), which broke the whole headless
#     browser path (Robot Framework + SeleniumLibrary).
#   * Documents/Media/OCR bundle (PDF · image · docx · ...):
#       - apt  : tesseract-ocr (+ eng/fra), qpdf, fonts-noto-cjk,
#                fonts-noto-color-emoji.
#       - pip  : PyMuPDF, pdfplumber, pdf2image, pikepdf, reportlab,
#                python-pptx, XlsxWriter, odfpy, pytesseract,
#                opencv-python-headless (see build_assets/requirements.txt).
#
#  Changes vs 1.2.0
#  ----------------
#   * Modern CLI: ripgrep, fd-find, bat, fzf, yq (mikefarah binary).
#   * Multimedia / docs: ffmpeg, imagemagick, poppler-utils, ghostscript,
#     pandoc → image and PDF processing, rich format conversion.
#   * Plotting: gnuplot-nox.
#   * Debug: strace, ltrace, gdb.
#   * Shell utilities: tmux, screen, parallel, expect, bc, dc.
#   * Compression: zstd, p7zip-full, lz4.
#   * Extended network: socat, tcpdump, mtr-tiny, iperf3.
#   * Language: golang-go (complete Go toolchain).
#   * Additional DB clients: redis-tools.
#   * Code navigation: universal-ctags.
#   * Python: ipython, httpie, ruff, mypy, black, watchdog, typer,
#     markdown, rich (already present): see build_assets/requirements.txt.
#
#  Changes vs 1.1.1 (reminder)
#  ---------------------------
#   * Many more Python libraries (complete Robot Framework ecosystem
#     + DB, SSH, data, crypto drivers...).
#   * Build toolchain present (build-essential, *-dev), so the user can
#     `pip install` an extra library at runtime and compile it.
#   * `sudo` installed + NOPASSWD for user 10001, so no need for "host"
#     root anymore: inside ITS container, the user has full powers.
#
#  The resulting .tar.gz stays self-contained: the runtime on the Elpis
#  server needs NO network access (apt/pip run only at BUILD time).
# ─────────────────────────────────────────────────────────────────────────

FROM debian:bookworm-slim

LABEL org.opencontainers.image.title="elpis/sandbox"
LABEL org.opencontainers.image.description="Persistent per-user Docker sandbox for Elpis"
LABEL org.opencontainers.image.version="1.7.1"

ARG DEBIAN_FRONTEND=noninteractive

# ─── 1. Debian packages ───────────────────────────────────────────────────
#  Grouped by use, to stay readable / editable.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
    # — system base —
    ca-certificates locales tzdata \
    bash coreutils findutils grep sed gawk diffutils \
    bzip2 xz-utils zip unzip gzip tar \
    procps psmisc lsof file tree htop \
    vim nano less \
    sudo \
    # — runtimes —
    python3 python3-pip python3-venv python3-dev \
    nodejs npm \
    golang-go \
    default-jdk-headless \
    rustc cargo \
    # — build toolchain (to compile a wheel at runtime) —
    build-essential pkg-config cmake ninja-build ccache \
    clang lld autoconf automake libtool \
    libffi-dev libssl-dev zlib1g-dev \
    libxml2-dev libxslt1-dev libjpeg-dev libpq-dev \
    # — VCS / transfers / network —
    git git-lfs curl wget jq \
    rsync openssh-client sshpass \
    iputils-ping dnsutils netcat-openbsd telnet \
    iptables util-linux \
    socat tcpdump mtr-tiny iperf3 \
    # — security / secrets —
    gnupg openssl age \
    # — database clients —
    sqlite3 default-mysql-client postgresql-client \
    redis-tools \
    # SQL Server / ODBC (drivers for pyodbc & pymssql) + MySQL headers
    unixodbc unixodbc-dev freetds-bin freetds-dev tdsodbc \
    default-libmysqlclient-dev \
    # — modern CLI / quality of life —
    ripgrep fd-find bat fzf \
    universal-ctags shellcheck \
    # — binary analysis / reverse engineering (Windows PE/DLL, ELF, firmware) —
    # NB: radare2 + upx were removed from bookworm/main → vendored below (step 3d).
    binutils-multiarch yara binwalk \
    # — debug / introspection —
    strace ltrace gdb \
    # — shell utilities —
    tmux screen parallel expect bc dc time \
    # — extra compression —
    zstd p7zip-full lz4 \
    # — multimedia / documents —
    ffmpeg imagemagick \
    poppler-utils ghostscript qpdf \
    pandoc \
    gnuplot-nox \
    # — OCR (tesseract: text extraction from images / scanned PDFs) —
    tesseract-ocr tesseract-ocr-eng tesseract-ocr-fra \
    # — Firefox / Selenium: runtime dependencies —
    libgtk-3-0 libdbus-glib-1-2 libxt6 libasound2 libpci3 libxtst6 \
    libnss3 libx11-xcb1 libxcomposite1 libxdamage1 libxrandr2 \
    libgbm1 libxshmfence1 libxcb1 \
    fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji \
    xvfb x11-utils xauth \
 && apt-get clean \
 && rm -rf /var/lib/apt/lists/*

# The container runs without NET_RAW (CAPABILITIES of packages/sandbox/src/container.ts): ping's
# cap_net_raw file capability would make it fail to run; without it, ping
# goes through the ordinary ICMP sockets that Docker opens to everyone
# (net.ipv4.ping_group_range).
RUN setcap -r /usr/bin/ping

# Debian names `fd-find` → `fdfind` and `bat` → `batcat` to avoid historical
# collisions. The expected symlinks are created so the standard CLI works
# (`fd`, `bat`).
RUN ln -sf /usr/bin/fdfind /usr/local/bin/fd \
 && ln -sf /usr/bin/batcat /usr/local/bin/bat

# UTF-8 locales
RUN echo "C.UTF-8 UTF-8" > /etc/locale.gen && locale-gen
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC

# ─── 2. Firefox ESR ───────────────────────────────────────────────────────
# The file is named .tar.bz2 but Mozilla may serve a tar.xz depending on the
# version. tar -xf auto-detects the format (bzip2 + xz-utils are installed).
COPY build_assets/firefox/firefox-esr.tar.bz2 /tmp/
RUN tar -xf /tmp/firefox-esr.tar.bz2 -C /opt/ \
 && ln -sf /opt/firefox/firefox /usr/local/bin/firefox \
 && rm /tmp/firefox-esr.tar.bz2

# Enterprise "air-gapped" policy: cuts ALL of Firefox's telemetry / updates /
# remote-settings / safebrowsing / captive-portal. Without it, each Firefox
# start attempts network calls (ads.mozilla.org, plausible.io,
# services.settings, MARS...) that HANG until the timeout behind a firewall
# that DROPs → SeleniumLibrary `Open Browser` fails. Firefox reads this file
# from ``<install>/distribution/policies.json``. (see the Selenium/air-gap fix of 1.5.0)
RUN mkdir -p /opt/firefox/distribution
COPY firefox-policies.json /opt/firefox/distribution/policies.json

# ─── 3. Geckodriver ───────────────────────────────────────────────────────
COPY build_assets/gecko/geckodriver-linux64.tar.gz /tmp/
RUN tar -xf /tmp/geckodriver-linux64.tar.gz -C /usr/local/bin/ \
 && chmod +x /usr/local/bin/geckodriver \
 && rm /tmp/geckodriver-linux64.tar.gz

# ─── 3b. yq (mikefarah, Go binary) ───────────────────────────────────────
# Debian's `yq` (Python wrapper) is slower and less ergonomic. The Go binary
# (~5 MB) is bundled directly.
COPY build_assets/yq/yq-linux64 /usr/local/bin/yq
RUN chmod +x /usr/local/bin/yq

# ─── 3c. Vendored DX / DB binaries (static Go/Rust, see build_offline) ─
# Same idiom as yq: downloaded by build_offline.sh into build_assets/, then
# COPYed here. No network access required to build the image.
#   gh       — GitHub CLI (PR/issues/releases)
#   shfmt    — shell script formatter (complements apt's shellcheck)
#   hadolint — Dockerfile linter
#   duckdb   — embedded analytical database CLI (SQL/DDL, Parquet, CSV)
#   delta    — readable git diff pager
COPY build_assets/shfmt/shfmt /usr/local/bin/shfmt
COPY build_assets/hadolint/hadolint /usr/local/bin/hadolint
RUN chmod +x /usr/local/bin/shfmt /usr/local/bin/hadolint

COPY build_assets/gh/gh.tar.gz /tmp/
RUN tar -xf /tmp/gh.tar.gz -C /tmp \
 && cp /tmp/gh_*/bin/gh /usr/local/bin/gh \
 && chmod +x /usr/local/bin/gh \
 && rm -rf /tmp/gh.tar.gz /tmp/gh_*

COPY build_assets/duckdb/duckdb_cli.zip /tmp/
RUN unzip -o /tmp/duckdb_cli.zip -d /usr/local/bin/ \
 && chmod +x /usr/local/bin/duckdb \
 && rm /tmp/duckdb_cli.zip

COPY build_assets/delta/delta.tar.gz /tmp/
RUN tar -xf /tmp/delta.tar.gz -C /tmp \
 && cp /tmp/delta-*/delta /usr/local/bin/delta \
 && chmod +x /usr/local/bin/delta \
 && rm -rf /tmp/delta.tar.gz /tmp/delta-*

# ─── 3d. Vendored reverse engineering tools (radare2 · upx) ───────────────
# radare2 AND upx-ucl were REMOVED from Debian bookworm (main), so the 1.4.0
# `apt install` fails ("no installation candidate" / "Unable to locate").
# They are vendored (build_offline.sh downloads them into build_assets/):
#   upx     — upstream static binary (no dependency).
#   radare2 — official self-contained .deb (Depends: libc6 only → dpkg -i is
#             enough, no network access or apt index required).
COPY build_assets/upx/upx /usr/local/bin/upx
RUN chmod +x /usr/local/bin/upx
COPY build_assets/radare2/radare2.deb /tmp/
RUN dpkg -i /tmp/radare2.deb \
 && rm /tmp/radare2.deb

# ─── 4. Python packages (see build_assets/requirements.txt) ────────────────
# PIP_ONLINE=1 (online build, the ./install.sh default): pip reads PyPI and
# the wheels folder is empty. PIP_ONLINE=0 (build_offline.sh --archive):
# everything comes from the precompiled wheels, without PyPI access.
ARG PIP_ONLINE=0
COPY build_assets/wheels /tmp/wheels/
COPY build_assets/requirements.txt /tmp/
RUN if [ "$PIP_ONLINE" = "1" ]; then \
        pip3 install --break-system-packages --no-cache-dir -r /tmp/requirements.txt; \
    else \
        pip3 install --break-system-packages --no-index \
            --find-links /tmp/wheels -r /tmp/requirements.txt; \
    fi \
 && rm -rf /tmp/wheels /tmp/requirements.txt /root/.cache

# ─── 5. Non-root user + sudo ──────────────────────────────────────────────
# User 10001 stays the default execution account, BUT it has sudo NOPASSWD:
# in its own container it can do anything (apt, system pip, chmod, chown,
# run a service...) without needing "host" root access. Host isolation is
# still ensured by Docker (namespaces, seccomp, no Docker socket mounted),
# see packages/sandbox/src/container.ts.
RUN groupadd -g 10001 elpis \
 && useradd -m -u 10001 -g 10001 -s /bin/bash elpis \
 && echo 'elpis ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/elpis \
 && chmod 0440 /etc/sudoers.d/elpis \
 && mkdir -p /work \
 && chown -R 10001:10001 /work \
 && chmod 0755 /work \
 && echo 'umask 0022' >> /etc/profile \
 && echo 'umask 0022' >> /etc/bash.bashrc

# ─── 6. Runtime configuration ─────────────────────────────────────────────
# PYTHONUSERBASE points INTO /work (mounted volume): a `pip install --user`
# done by the user at runtime therefore persists from one container to the next.
ENV MOZ_HEADLESS=1 \
    MOZ_HEADLESS_WIDTH=1920 \
    MOZ_HEADLESS_HEIGHT=1080 \
    # Selenium Manager (Selenium 4) MUST NOT phone home to github.com /
    # raw.githubusercontent.com / plausible.io to "manage" geckodriver:
    # air-gapped, that adds ~10 s per open and breaks the browser behind a
    # firewall that DROPs. SE_OFFLINE forces the use of the PATH geckodriver
    # (the vendored one), SE_AVOID_STATS cuts the manager's telemetry.
    SE_OFFLINE=true \
    SE_AVOID_STATS=true \
    HOME=/work \
    PYTHONUSERBASE=/work/.python-user \
    PATH="/work/.python-user/bin:/work/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_BREAK_SYSTEM_PACKAGES=1

HEALTHCHECK --interval=60s --timeout=5s --start-period=10s --retries=3 \
    CMD pgrep -f "sleep infinity" || exit 1

# ─── 7. Entrypoint ────────────────────────────────────────────────────────
# The container starts briefly as root (iptables setup if ELPIS_ALLOWLIST),
# then switches to UID 10001 through setpriv for the CMD.
COPY entrypoint.sh /entrypoint.sh
RUN chmod 0755 /entrypoint.sh

WORKDIR /work
# No "USER 10001": the entrypoint handles the privilege drop itself.
ENTRYPOINT ["/entrypoint.sh"]
CMD ["sleep", "infinity"]
