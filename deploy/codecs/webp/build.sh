#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# deploy/codecs/webp/build.sh — libwebp WebAssembly codecs of the image thread, pinned versions; --verify compares with SHA256SUMS and writes nothing.
set -euo pipefail
export LC_ALL=C

EMSDK_VERSION="6.0.11"
EMSDK_COMMIT="dd8e25632640cfc1fb570c7fa4cc374e8a5e5a72"
LIBWEBP_VERSION="1.6.0"
LIBWEBP_SHA256="e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="$ROOT/packages/images/src/webp"
WORK="${ELPIS_CODECS_TRAVAIL:-$HOME/.cache/elpis-codecs}"
VERIFY=0
[ "${1:-}" = "--verify" ] && VERIFY=1

mkdir -p "$WORK"
emsdk="$WORK/emsdk-$EMSDK_VERSION"
[ -d "$emsdk" ] || git clone --quiet --depth 1 --branch "$EMSDK_VERSION" https://github.com/emscripten-core/emsdk.git "$emsdk"
[ "$(git -C "$emsdk" rev-parse HEAD)" = "$EMSDK_COMMIT" ] || { echo "emsdk $EMSDK_VERSION: unexpected commit" >&2; exit 1; }
"$emsdk/emsdk" install "$EMSDK_VERSION" >/dev/null
"$emsdk/emsdk" activate "$EMSDK_VERSION" >/dev/null
# shellcheck disable=SC1091
source "$emsdk/emsdk_env.sh" >/dev/null 2>&1

archive="$WORK/libwebp-$LIBWEBP_VERSION.tar.gz"
url="https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-$LIBWEBP_VERSION.tar.gz"
for f in "" .asc; do
    [ -f "$archive$f" ] || { curl -fsSL --retry 3 -o "$archive$f.part" "$url$f" && mv "$archive$f.part" "$archive$f"; }
done
echo "$LIBWEBP_SHA256  $archive" | sha256sum -c --quiet -
# The archive is signed with WebP's release key (6B0E 6B70 976D E303 EDF2 F601 F9C3 D6BD B823 2B5D).
mkdir -p -m 700 "$WORK/gnupg"
gpg --batch --quiet --homedir "$WORK/gnupg" --dearmor < "$HERE/webp-release-key.asc" > "$WORK/webp-release-key.gpg"
gpgv --quiet --keyring "$WORK/webp-release-key.gpg" "$archive.asc" "$archive"
src="$WORK/libwebp-$LIBWEBP_VERSION"
rm -rf "$src" "$WORK/output" && tar xzf "$archive" -C "$WORK" && mkdir -p "$WORK/output/dec" "$WORK/output/enc"

# -DNDEBUG like the upstream build; no machine path in the .wasm; stack first (an overflow stops cleanly).
options=(-O3 -DNDEBUG -I"$src" -ffile-prefix-map="$WORK"=. -sSTANDALONE_WASM --no-entry -sALLOW_MEMORY_GROWTH=1
    -sMAXIMUM_MEMORY=4GB -sFILESYSTEM=0 -sERROR_ON_UNDEFINED_SYMBOLS=1 -Wl,--stack-first)
common=("$src"/src/dsp/*.c "$src"/src/utils/*.c)
emcc "${options[@]}" "$HERE/elpis_webp_dec.c" "$src"/src/dec/*.c "$src"/src/demux/*.c "${common[@]}" \
    -sEXPORTED_FUNCTIONS=_malloc,_free,_elpis_webp_decode,_WebPGetDecoderVersion,_WebPGetDemuxVersion \
    -o "$WORK/output/dec/webp_dec.wasm"
emcc "${options[@]}" "$HERE/elpis_webp_enc.c" "$src"/src/enc/*.c "$src"/sharpyuv/*.c "${common[@]}" \
    -sEXPORTED_FUNCTIONS=_malloc,_free,_elpis_webp_encode,_elpis_webp_free,_WebPGetEncoderVersion \
    -o "$WORK/output/enc/webp_enc.wasm"
cp "$src/COPYING" "$WORK/output/COPYING" && cp "$src/PATENTS" "$WORK/output/PATENTS"
chmod 644 "$WORK"/output/*/*.wasm

checksums="$(cd "$WORK/output" && sha256sum dec/webp_dec.wasm enc/webp_enc.wasm COPYING PATENTS)"
if [ "$VERIFY" = 1 ]; then
    diff <(echo "$checksums") "$HERE/SHA256SUMS" && echo "WebP codecs identical to SHA256SUMS"
    exit
fi
rm -rf "$OUT" && mkdir -p "$OUT" && cp -r "$WORK/output/." "$OUT/"
echo "$checksums" > "$HERE/SHA256SUMS"
echo "libwebp $LIBWEBP_VERSION (emsdk $EMSDK_VERSION) → ${OUT#"$ROOT"/}"
