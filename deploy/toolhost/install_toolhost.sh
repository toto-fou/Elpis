#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  install_toolhost.sh — installs the Elpis tool host on a DEDICATED
#  machine (VM, server): Node.js and the TS host bundle, the venv (ruff,
#  lint of the editor), the sandbox image, the token, toolhost.json, the
#  elpis-toolhost systemd unit. Run it FROM a copy of the repository.
#
#    sudo bash deploy/toolhost/install_toolhost.sh /opt/elpis toolhost.example.lan
#
#  What the machine must have: python3 (3.11+), docker (the `elpis` user
#  in the docker group). Without network: OFFLINE_DIR=<extracted package>
#  (offline package from make_release.sh, same architecture: node/,
#  toolhost/, wheels/). Bundle built on the spot (no package):
#  build-essential and python3 (npm ci compiles node-pty), access to the
#  npm registry.
#  Office previews of the editor and PDF: drawn on THIS machine, with its fonts:
#  apt install fonts-dejavu-core fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-symbola.
# =====================================================================
set -euo pipefail
DEST="${1:-/opt/elpis}"
HOSTNAME_TLS="${2:-}"
SRC="$(cd "$(dirname "$0")/../.." && pwd)"

# Copies the repository SRC to DEST, keeping the machine's configuration (toolhost.json, Caddyfile.toolhost), the node/ runtime, data and dependencies.
copy_repo() {
    rsync -a --delete --exclude 'user_db' --exclude 'user_sandboxes' --exclude '.git' \
          --exclude 'venv' --exclude 'node_modules' \
          --exclude '/toolhost.json' --exclude '/Caddyfile.toolhost' --exclude '/node' "$1/" "$2/"
}

echo "--- Copying the repository to $DEST ---"
mkdir -p "$DEST"
copy_repo "$SRC" "$DEST"
mkdir -p "$DEST/user_db" "$DEST/../user_sandboxes"

echo "--- Python environment (offline wheels if present) ---"
cd "$DEST"
python3 -m venv venv
WHEELS_DIR="${WHEELS_DIR:-${OFFLINE_DIR:+$OFFLINE_DIR/wheels}}"
if [ -n "${WHEELS_DIR:-}" ]; then
    venv/bin/pip install --no-index --find-links "$WHEELS_DIR" -r requirements.txt
else
    venv/bin/pip install -r requirements.txt
fi

echo "--- Node.js and the TS tool host bundle ---"
o=()
[ -n "${OFFLINE_DIR:-}" ] && o=(--offline "$OFFLINE_DIR")
bash deploy/node/installer.sh node "${o[@]}"
bash deploy/node/installer.sh toolhost "${o[@]}"

echo "--- Sandbox image ---"
IMAGE="$(deploy/docker/sandbox/build_offline.sh --print-image)"
if docker image inspect "$IMAGE" >/dev/null 2>&1; then
    echo "  $IMAGE already present."
elif [ -n "${SANDBOX_ARCHIVE:-}" ]; then
    bash deploy/docker/sandbox/load_image.sh "$SANDBOX_ARCHIVE"
else
    bash deploy/docker/sandbox/build_offline.sh \
        || echo "  (image not built: rerun deploy/docker/sandbox/build_offline.sh)"
fi

echo "--- Service token ---"
if [ ! -s user_db/.local_mcp_token ]; then
    ( umask 077; python3 -c 'import secrets; print("ELPIS_" + secrets.token_hex(32))' > user_db/.local_mcp_token )
    echo "  token generated: user_db/.local_mcp_token, to copy into the APP's mcp.json (\${file:…})"
fi

echo "--- toolhost.json ---"
if [ ! -f toolhost.json ]; then
    cp deploy/toolhost/toolhost.example.json toolhost.json
    echo "  toolhost.json created from the example: fill in app_url, bind, families."
    echo "  bind.host = 127.0.0.1 (behind Caddyfile.toolhost); without a TLS front end:"
    echo "  private IP or 0.0.0.0, port 8765 filtered to the Elpis host."
fi

if [ -n "$HOSTNAME_TLS" ]; then
    sed "s/toolhost.example.lan/$HOSTNAME_TLS/" deploy/toolhost/Caddyfile.toolhost > "$DEST/Caddyfile.toolhost"
    echo "  Caddyfile.toolhost ready for $HOSTNAME_TLS (caddy run --config Caddyfile.toolhost)"
fi

echo "--- systemd units ---"
sed "s#/opt/elpis#$DEST#g" deploy/toolhost/elpis-toolhost.service > /etc/systemd/system/elpis-toolhost.service
# Unit of an earlier version: elpis-tools no longer exists.
systemctl disable --now elpis-tools.service 2>/dev/null || true  # unit absent on a fresh install
rm -f /etc/systemd/system/elpis-tools.service
systemctl daemon-reload
systemctl enable elpis-toolhost.service
echo "  systemctl start elpis-toolhost   then   curl http://127.0.0.1:8765/health"
