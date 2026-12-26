#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  build_whisper.sh — builds whisper.cpp on the recognition machine.
#
#    sudo bash deploy/voice/stt/build_whisper.sh [TARGET]
#
#  TARGET: cpu (default) | cuda | vulkan | rocm
#
#  Windows binaries and llama.cpp binaries already installed are of no use
#  here: whisper.cpp is another project, with its own server.
#
#  Result: /opt/elpis-voice/bin/whisper-server
#
#  ELPIS_VOICE_HOST: listen address (default 127.0.0.1, Elpis on this
#  machine; private IP or 0.0.0.0 if Elpis runs elsewhere).
# =====================================================================
set -euo pipefail

TARGET="${1:-cpu}"
DEST="${DEST:-/opt/elpis-voice}"
SRC="$DEST/src/whisper.cpp"
VERSION="${WHISPER_VERSION:-master}"

echo "--- Build dependencies ---"
if command -v apt-get >/dev/null 2>&1; then
    apt-get update -qq
    apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl
elif command -v dnf >/dev/null 2>&1; then
    dnf install -y gcc-c++ cmake git ca-certificates curl
else
    echo "  (unknown package manager — build-essential, cmake and git are needed)"
fi

echo "--- Source ($VERSION) ---"
mkdir -p "$DEST/src"
if [ -d "$SRC/.git" ]; then
    git -C "$SRC" fetch --depth 1 origin "$VERSION"
    git -C "$SRC" checkout -f FETCH_HEAD
else
    git clone --depth 1 --branch "$VERSION" https://github.com/ggml-org/whisper.cpp "$SRC" \
        || git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$SRC"
fi

echo "--- Build (target: $TARGET) ---"
CMAKE_FLAGS="-DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON"
case "$TARGET" in
    cpu)    ;;
    cuda)   CMAKE_FLAGS="$CMAKE_FLAGS -DGGML_CUDA=ON" ;;
    vulkan) CMAKE_FLAGS="$CMAKE_FLAGS -DGGML_VULKAN=ON" ;;
    rocm)   CMAKE_FLAGS="$CMAKE_FLAGS -DGGML_HIP=ON" ;;
    *) echo "Unknown target: $TARGET (cpu|cuda|vulkan|rocm)" >&2; exit 2 ;;
esac

cmake -S "$SRC" -B "$SRC/build" $CMAKE_FLAGS
cmake --build "$SRC/build" --config Release -j "$(nproc)"

echo "--- Installation ---"
mkdir -p "$DEST/bin" "$DEST/models"
# The binary changed name and location across versions: take the first one that
# exists rather than bet on a path.
FOUND=""
for c in "$SRC/build/bin/whisper-server" "$SRC/build/bin/server" "$SRC/build/examples/server/whisper-server"; do
    [ -x "$c" ] && FOUND="$c" && break
done
if [ -z "$FOUND" ]; then
    echo "whisper-server not found after build — look in $SRC/build" >&2
    exit 1
fi
install -m 0755 "$FOUND" "$DEST/bin/whisper-server"
# The GPU backends are libraries loaded dynamically next to the binary.
find "$SRC/build" \( -name 'libggml*.so' -o -name 'libwhisper*.so' \) | while read -r so; do
    install -m 0644 "$so" "$DEST/bin/" || echo "[warn] $so not copied: the binary will fall back to CPU." >&2
done

id -u elpis >/dev/null 2>&1 || useradd --system --home "$DEST" --shell /usr/sbin/nologin elpis
chown -R elpis:elpis "$DEST"

echo "--- systemd unit ---"
sed -e "s#/opt/elpis-voice#$DEST#g" \
    -e "s#^Environment=WHISPER_HOST=.*#Environment=WHISPER_HOST=${ELPIS_VOICE_HOST:-127.0.0.1}#" \
    "$(dirname "$0")/elpis-whisper.service" > /etc/systemd/system/elpis-whisper.service
systemctl daemon-reload

echo
echo "Built: $DEST/bin/whisper-server"
echo "Next:  sudo bash $(dirname "$0")/fetch_models.sh"
echo "Then:  sudo systemctl enable --now elpis-whisper"
