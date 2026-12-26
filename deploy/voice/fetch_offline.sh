#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  fetch_offline.sh — prepares the voice engine OFFLINE BUNDLE.
#
#  Run it on a CONNECTED machine (the development machine will do), then
#  carry the deploy/voice/ folder by COPY.
#
#    bash deploy/voice/fetch_offline.sh [--model small-q5_1,large-v3-turbo-q5_0]
#                                       [--voices fr_FR-siwis-medium,fr_FR-tom-medium]
#                                       [--target cpu|cuda|vulkan|rocm]
#                                       [--python python3] [--docker IMAGE]
#                                       [--skip-build] [--with-debs]
#                                       [--with-sources]
#
#  Produces deploy/voice/offline/:
#      bin/       whisper-server COMPILED HERE + its libraries
#      models/    ggml-<model>.bin
#      voices/    the Piper voices (.onnx + .onnx.json)
#      wheels/    the Python wheels of the synthesis service
#      debs/      python3 + python3-venv (only with --with-debs)
#      src/       the whisper.cpp source (fallback if the binary does not run)
#      SOURCES-GPL.txt, OFFRE-SOURCES.txt   piper-tts (GPL-3.0-or-later): version,
#                 corresponding source, 3-year written offer; sources/ with
#                 --with-sources (piper-tts source archive downloaded from PyPI)
#      MANIFEST.txt
#
#  The target then needs NO network access, no compiler and no pip.
#
#  ⚠ The binary is compiled here: it must run over there. Compile on a machine
#    of the same distribution as the target (or older): glibc is not backward
#    compatible. install_offline.sh checks that the binary starts and rebuilds
#    it from src/ if it does not.
# =====================================================================
set -euo pipefail

# small by default: the default target is the CPU (--target cpu), where bigger
# models cannot keep up with speech.
MODEL="small-q5_1"
VOICES="fr_FR-siwis-medium"
TARGET="cpu"
PY="python3"
IMAGE=""
SKIP_BUILD=0
WITH_DEBS=0
WITH_SOURCES=0
while [ $# -gt 0 ]; do
    case "$1" in
        --model)  MODEL="$2";  shift 2 ;;
        --voices) VOICES="$2"; shift 2 ;;
        --target) TARGET="$2"; shift 2 ;;
        --python) PY="$2";     shift 2 ;;
        # Builds and downloads the wheels INSIDE this Docker image: THE way to make a
        # bundle for a distribution other than the preparation machine (glibc is not
        # backward compatible: a Debian 13 binary does not start on Debian 12).
        --docker) IMAGE="$2";  shift 2 ;;
        # Touches NEITHER the binary NOR the wheels: only adds models and voices to an
        # existing bundle. Required when the bundle was built for another distribution
        # than the preparation machine: a plain rerun would overwrite the Debian 12
        # binary with one built here, which would not start there.
        --skip-build) SKIP_BUILD=1; shift ;;
        # python3 and python3-venv as .deb, for a target WITHOUT a local Debian
        # repository. Useless otherwise: they are base packages, and the bundle only
        # carries what no repository has (the whisper binary, its libs, the
        # piper/onnxruntime wheels).
        --with-debs) WITH_DEBS=1; shift ;;
        # Downloads the piper-tts source archive (GPL) into sources/: ship it with the
        # bundle if redistributed (otherwise the written offer OFFRE-SOURCES.txt applies).
        --with-sources) WITH_SOURCES=1; shift ;;
        -h|--help) sed -n '2,34p' "$0"; exit 0 ;;
        *) echo "Unknown option: $1" >&2; exit 2 ;;
    esac
done

HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE="$HERE/offline"
WHISPER_VERSION="${WHISPER_VERSION:-master}"
HF_WHISPER="https://huggingface.co/ggerganov/whisper.cpp/resolve/main"
HF_PIPER="https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR"

# HuggingFace path of each French voice.
voice_path() {
    case "$1" in
        fr_FR-siwis-medium)  echo "siwis/medium" ;;
        fr_FR-siwis-low)     echo "siwis/low" ;;
        fr_FR-upmc-medium)   echo "upmc/medium" ;;
        fr_FR-tom-medium)    echo "tom/medium" ;;
        fr_FR-gilles-low)    echo "gilles/low" ;;
        fr_FR-mls-medium)    echo "mls/medium" ;;
        fr_FR-mls_1840-low)  echo "mls_1840/low" ;;
        *) return 1 ;;
    esac
}

# Idempotent download: .part then rename, so an interruption never leaves a
# truncated file that would pass for complete.
download() {
    local url="$1" dest="$2"
    if [ -s "$dest" ]; then echo "    already there: $(basename "$dest")"; return; fi
    echo "    $(basename "$dest")"
    curl -fL --progress-bar -o "$dest.part" "$url"
    mv "$dest.part" "$dest"
}

mkdir -p "$BUNDLE/bin" "$BUNDLE/models" "$BUNDLE/voices" "$BUNDLE/wheels" "$BUNDLE/src"

if [ "$SKIP_BUILD" = "1" ]; then
    echo "--- 1/5 + 2/5  Binary kept (--skip-build) ---"
    [ -x "$BUNDLE/bin/whisper-server" ] \
        || { echo "No binary in $BUNDLE/bin: --skip-build has nothing to keep." >&2; exit 1; }
    echo "    $(cat "$BUNDLE/DISTRIBUTION" 2>/dev/null || echo 'unknown origin')"  # no DISTRIBUTION file: shown as unknown
else

echo "--- 1/5  whisper.cpp source ($WHISPER_VERSION) ---"
SRC="$BUNDLE/src/whisper.cpp"
# The build container runs as root: the host git then refuses to work in a
# repository whose owner changed ("dubious ownership").
git config --global --add safe.directory "$SRC" || echo "[warn] safe.directory not set: git may refuse the repository (dubious ownership)." >&2
if [ -d "$SRC/.git" ]; then
    git -C "$SRC" fetch --depth 1 origin "$WHISPER_VERSION" && git -C "$SRC" checkout -f FETCH_HEAD
else
    git clone --depth 1 --branch "$WHISPER_VERSION" https://github.com/ggml-org/whisper.cpp "$SRC" \
        || git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$SRC"
fi
git -C "$SRC" rev-parse --short HEAD > "$BUNDLE/src/REVISION"

if [ -n "$IMAGE" ]; then
    echo "--- 2/5 + 5/5  Build and wheels IN $IMAGE ---"
    command -v docker >/dev/null 2>&1 || { echo "docker not found" >&2; exit 1; }
    docker run --rm -v "$BUNDLE:/bundle" -v "$HERE/tts:/tts:ro" \
        -e TARGET="$TARGET" -e UIDGID="$(id -u):$(id -g)" \
        "$IMAGE" bash -c '
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
# The container runs as root: without this trap, a failed build leaves a root-owned
# tree on the host that a rerun can no longer delete.
trap "chown -R $UIDGID /bundle 2>/dev/null || true" EXIT  # best effort at exit: host ownership only
echo "  container distribution: $(. /etc/os-release && echo "$PRETTY_NAME")"
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
    build-essential cmake git ca-certificates curl python3-venv python3-pip
# -DGGML_NATIVE=OFF is REQUIRED for a redistributable bundle: by default ggml builds
# with -march=native, i.e. for the PREPARATION machine CPU, and the binary would die
# with SIGILL on an older target. It also unblocks the build with GCC 12 (Debian 12),
# which refuses to inline FMA intrinsics outside an explicit -mfma context.
# (No apostrophe in this block: it lives in a single-quoted bash -c.)
FLAGS="-DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DGGML_NATIVE=OFF"
case "$TARGET" in
    cuda)   FLAGS="$FLAGS -DGGML_CUDA=ON" ;;
    vulkan) FLAGS="$FLAGS -DGGML_VULKAN=ON" ;;
    rocm)   FLAGS="$FLAGS -DGGML_HIP=ON" ;;
esac
cmake -S /bundle/src/whisper.cpp -B /bundle/src/whisper.cpp/build $FLAGS >/dev/null
cmake --build /bundle/src/whisper.cpp/build --config Release -j "$(nproc)" >/dev/null
for c in /bundle/src/whisper.cpp/build/bin/whisper-server \
         /bundle/src/whisper.cpp/build/bin/server; do
    [ -x "$c" ] && install -m 0755 "$c" /bundle/bin/whisper-server && break
done
[ -x /bundle/bin/whisper-server ] || { echo "whisper-server not found" >&2; exit 1; }
find /bundle/src/whisper.cpp/build \( -name "libggml*.so*" -o -name "libwhisper*.so*" \) \
     -exec install -m 0644 {} /bundle/bin/ \; || echo "[warn] GPU libraries not copied: the binary will fall back to CPU." >&2
# Dependencies OUTSIDE glibc: present here because build-essential pulls them in,
# absent from a minimal Debian and from many bare servers. The bundle must be
# self-contained: ship them next to the binary, where LD_LIBRARY_PATH finds them.
# libgomp = OpenMP runtime, required by ggml.
for extra in libgomp.so.1; do
    # sed rather than awk: no $NF to escape in a bash -c already in single quotes.
    # ldconfig prints "name (abi) => /full/path".
    src="$(ldconfig -p | sed -n "s|.*=> \(/.*$extra\)|\1|p" | head -1)"
    if [ -n "$src" ] && [ -e "$src" ]; then
        install -m 0644 "$src" "/bundle/bin/$extra" && echo "  vendored: $extra"
    else
        echo "  WARNING: $extra not found, the bundle will not be self-contained" >&2
    fi
done
# The wheels must match the TARGET Python: the container one IS the target
# distribution one.
python3 -m pip download -q -r /tts/requirements.txt -d /bundle/wheels
python3 -V > /bundle/PYTHON_CIBLE
. /etc/os-release && echo "$PRETTY_NAME (glibc $(ldd --version | head -1 | grep -oE "[0-9]+\.[0-9]+$"))" > /bundle/DISTRIBUTION
chown -R "$UIDGID" /bundle
'
    # The image is what lets you REDO the bundle identically; only the host knows
    # it, not the container that wrote the file.
    [ -s "$BUNDLE/DISTRIBUTION" ] && sed -i "1s|^|$IMAGE — |" "$BUNDLE/DISTRIBUTION"
    echo "    $(cat "$BUNDLE/DISTRIBUTION" 2>/dev/null)"  # display only
    echo "    $(cat "$BUNDLE/PYTHON_CIBLE" 2>/dev/null)"  # display only: absent without wheels

    # ── Target Python, as packages ───────────────────────────────────────────
    # A bare Debian has no python3, and those that have it almost never have
    # python3-venv (ensurepip lives in a separate package). Without these .deb
    # files, the bundle is self-contained for recognition and stops dead on synthesis.
    # A NEW container each time: the build one already has the packages installed,
    # so --download-only would download nothing there.
    if [ "$WITH_DEBS" = "1" ]; then
    echo "--- 2bis/5  Target Python packages ---"
    docker run --rm -v "$BUNDLE:/bundle" -e UIDGID="$(id -u):$(id -g)" "$IMAGE" bash -c '
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
trap "chown -R $UIDGID /bundle/debs 2>/dev/null || true" EXIT  # best effort at exit: host ownership only
mkdir -p /bundle/debs && rm -f /bundle/debs/*.deb
apt-get update -qq
apt-get install -y -qq --no-install-recommends --download-only python3 python3-venv
cp /var/cache/apt/archives/*.deb /bundle/debs/
' >/dev/null 2>&1 || { echo "    WARNING: python packages not retrieved" >&2; }
    echo "    $(ls "$BUNDLE/debs"/*.deb 2>/dev/null | wc -l) package(s), $(du -sh "$BUNDLE/debs" 2>/dev/null | cut -f1)"  # display only
    fi
else

echo "--- 2/5  Build (target: $TARGET) ---"
# -DGGML_NATIVE=OFF is REQUIRED for a redistributable bundle: by default ggml builds
# with -march=native, i.e. for the PREPARATION machine CPU, and the binary would die
# with SIGILL on an older target. It also unblocks the build with GCC 12 (Debian 12),
# which refuses to inline FMA intrinsics outside an explicit -mfma context.
FLAGS="-DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DGGML_NATIVE=OFF"
case "$TARGET" in
    cpu)    ;;
    cuda)   FLAGS="$FLAGS -DGGML_CUDA=ON" ;;
    vulkan) FLAGS="$FLAGS -DGGML_VULKAN=ON" ;;
    rocm)   FLAGS="$FLAGS -DGGML_HIP=ON" ;;
    *) echo "Unknown target: $TARGET (cpu|cuda|vulkan|rocm)" >&2; exit 2 ;;
esac
cmake -S "$SRC" -B "$SRC/build" $FLAGS
cmake --build "$SRC/build" --config Release -j "$(nproc)"

FOUND=""
for c in "$SRC/build/bin/whisper-server" "$SRC/build/bin/server" \
         "$SRC/build/examples/server/whisper-server"; do
    [ -x "$c" ] && FOUND="$c" && break
done
[ -n "$FOUND" ] || { echo "whisper-server not found after build" >&2; exit 1; }
install -m 0755 "$FOUND" "$BUNDLE/bin/whisper-server"
# The backends (BLAS, CUDA, Vulkan) are libraries loaded dynamically NEXT TO the
# binary: without them it falls back to bare CPU.
find "$SRC/build" \( -name 'libggml*.so*' -o -name 'libwhisper*.so*' \) -exec install -m 0644 {} "$BUNDLE/bin/" \; || echo "[warn] GPU libraries not copied: the binary will fall back to CPU." >&2
echo "    binary, shared libraries: $(find "$BUNDLE/bin" -name '*.so*' | wc -l)"

fi
echo "$TARGET" > "$BUNDLE/CIBLE"
fi

echo "--- 3/5  Recognition models ---"
# A list: bundling a big model AND a light one is fine, to fall back on the
# second if the target machine has no GPU.
IFS=',' read -ra MODELS <<< "$MODEL"
for m in "${MODELS[@]}"; do
    m="$(echo "$m" | tr -d ' ')"
    [ -n "$m" ] || continue
    download "$HF_WHISPER/ggml-${m}.bin" "$BUNDLE/models/ggml-${m}.bin"
done

echo "--- 4/5  Piper voices ---"
IFS=',' read -ra VOICE_LIST <<< "$VOICES"
for name in "${VOICE_LIST[@]}"; do
    name="$(echo "$name" | tr -d ' ')"
    if ! path="$(voice_path "$name")"; then
        echo "    unknown voice, skipped: $name" >&2
        continue
    fi
    download "$HF_PIPER/$path/$name.onnx"      "$BUNDLE/voices/$name.onnx"
    download "$HF_PIPER/$path/$name.onnx.json" "$BUNDLE/voices/$name.onnx.json"
done

if [ -z "$IMAGE" ] && [ "$SKIP_BUILD" != "1" ]; then
echo "--- 5/5  Python wheels of the synthesis service ---"
# ⚠ Wheels are tied to the Python version AND the architecture. Use the SAME minor
#   Python as the target, or pip will refuse to install them.
echo "    python: $("$PY" -V 2>&1) — the target must have the same x.y"
"$PY" -m pip download -r "$HERE/tts/requirements.txt" -d "$BUNDLE/wheels" \
    || { echo "pip download failed — is pip up to date?" >&2; exit 1; }
fi

echo "--- GPL sources (piper-tts) ---"
PIPER_VERSION="$(ls "$BUNDLE/wheels" 2>/dev/null | sed -n 's/^piper_tts-\([^-]*\)-.*/\1/p' | head -1)"  # no wheels folder: version unknown below
PIPER_VERSION="${PIPER_VERSION:-unknown}"
{
    echo "piper-tts $PIPER_VERSION: GPL-3.0-or-later, shipped as a wheel in wheels/ (with its dependencies under their own licenses)."
    echo "Corresponding source: https://pypi.org/project/piper-tts/$PIPER_VERSION/#files (sdist archive) and https://github.com/OHF-Voice/piper1-gpl."
    echo "The piper-tts wheel also bundles espeak-ng (GPL-3.0-or-later): https://github.com/espeak-ng/espeak-ng."
    echo "Archives downloaded with --with-sources: sources/."
} > "$BUNDLE/SOURCES-GPL.txt"
cat > "$BUNDLE/OFFRE-SOURCES.txt" <<'OFFER'
Written offer of the corresponding source code

This bundle contains piper-tts and espeak-ng, under GPL-3.0-or-later. For three (3)
years from receipt of the bundle, anyone holding it may obtain the complete
corresponding source code of these programs (for the physical cost of providing it,
or free of charge by download) by asking the maintainer: toto-fou,
https://github.com/toto-fou (issue on the Elpis repository, or private message
through GitHub). SOURCES-GPL.txt gives the version and origin of each source.
OFFER
if [ "$WITH_SOURCES" = "1" ]; then
    mkdir -p "$BUNDLE/sources"
    [ "$PIPER_VERSION" != "unknown" ] || { echo "piper-tts version not found in wheels/: --with-sources is not possible." >&2; exit 1; }
    url="$(curl -fsSL "https://pypi.org/pypi/piper-tts/$PIPER_VERSION/json" \
        | "$PY" -c 'import json,sys; print(next(u["url"] for u in json.load(sys.stdin)["urls"] if u["packagetype"] == "sdist"))')" \
        || { echo "piper-tts $PIPER_VERSION source archive not found on PyPI." >&2; exit 1; }
    download "$url" "$BUNDLE/sources/$(basename "$url")"
fi

echo "--- MANIFEST ---"
{
    echo "# Elpis voice engine offline bundle"
    echo "# produced on $(date -Iseconds) on $(uname -srm)"
    echo "# whisper.cpp $(cat "$BUNDLE/src/REVISION") compiled for: $(cat "$BUNDLE/CIBLE" 2>/dev/null || echo "$TARGET")"  # no CIBLE file: current target
    # The provenance describes the BUNDLE BINARY, not the machine running the
    # script: with --skip-build they are two different distributions, and the
    # first one decides whether the binary starts on the target.
    if [ -s "$BUNDLE/DISTRIBUTION" ]; then
        echo "# compiled in: $(cat "$BUNDLE/DISTRIBUTION")"
        echo "# Python of the wheels: $(cat "$BUNDLE/PYTHON_CIBLE" 2>/dev/null)"  # display only
    else
        echo "# compiled on: $(. /etc/os-release && echo "$PRETTY_NAME")"
        echo "# Python of the wheels: $("$PY" -V 2>&1)"
    fi
    echo
    ( cd "$BUNDLE" && PARTS=""
      for d in bin models voices wheels debs sources; do [ -d "$d" ] && PARTS="$PARTS $d"; done
      find $PARTS -type f -print0 | sort -z | xargs -0 sha256sum )
} > "$BUNDLE/MANIFEST.txt"

# ── Check: does the binary START in the target distribution? ─────────────────
# A bundle that declares itself ready without anyone running the binary means a
# failure found at install time, on the customer machine. Two minutes here beat a
# round trip there.
if [ -n "$IMAGE" ] && [ "$SKIP_BUILD" != "1" ] && [ -x "$BUNDLE/bin/whisper-server" ]; then
    echo "--- Check in $IMAGE ---"
    if docker run --rm -v "$BUNDLE:/bundle:ro" "$IMAGE" \
        env LD_LIBRARY_PATH=/bundle/bin /bundle/bin/whisper-server --help >/dev/null 2>&1; then
        echo "    the binary starts"
    else
        echo "    FAILED: the binary does not start in $IMAGE." >&2
        echo "    The bundle is not usable as is." >&2
        exit 1
    fi
    # The glibc version actually required: IT decides whether the binary runs on
    # the target, not the container distribution.
    needed="$(docker run --rm -v "$BUNDLE:/bundle:ro" "$IMAGE" bash -c \
        'apt-get install -y -qq binutils >/dev/null 2>&1; objdump -T /bundle/bin/whisper-server 2>/dev/null \
         | grep -oE "GLIBC_[0-9]+\.[0-9]+" | sort -uV | tail -1' 2>/dev/null || true)"  # glibc line is informational: shown only when found
    [ -n "$needed" ] && echo "    glibc required: ${needed#GLIBC_}"

    # And the other half of the bundle: do the wheels REALLY install, offline,
    # with the target Python? This breaks most often (version mismatch), and it
    # only shows in a test like this one.
    if docker run --rm -v "$BUNDLE:/bundle:ro" -v "$HERE/tts:/tts:ro" "$IMAGE" bash -c '
set -e
apt-get update -qq >/dev/null 2>&1
apt-get install -y -qq --no-install-recommends python3-venv >/dev/null 2>&1
python3 -m venv /tmp/v
/tmp/v/bin/pip install --no-index --find-links /bundle/wheels -r /tts/requirements.txt --quiet
/tmp/v/bin/python -c "import fastapi, uvicorn, numpy, onnxruntime, piper"
' >/dev/null 2>&1; then
        echo "    the wheels install offline"
    else
        echo "    FAILED: the wheels do not install in $IMAGE." >&2
        echo "    Python version of the target? Missing wheels?" >&2
        exit 1
    fi
fi

echo
echo "Bundle ready: $BUNDLE ($(du -sh "$BUNDLE" | cut -f1))"
du -sh "$BUNDLE"/bin "$BUNDLE"/models "$BUNDLE"/voices "$BUNDLE"/wheels "$BUNDLE"/debs 2>/dev/null | sed 's/^/    /'  # summary only: a part may be absent in this bundle
echo
echo "Carry the deploy/voice/ folder as is, then on the target:"
echo "    sudo bash deploy/voice/install_offline.sh"
