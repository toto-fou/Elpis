#!/bin/bash
# SPDX-License-Identifier: MIT
# =====================================================================
#  fetch_voices.sh — downloads a French Piper voice.
#
#    sudo bash deploy/voice/tts/fetch_voices.sh [VOICE ...]
#
#  No argument: fr_FR-siwis-medium (female, clear, 22,050 Hz).
#  Others: fr_FR-tom-medium (male, 44.1 kHz), fr_FR-upmc-medium
#          (two speakers), fr_FR-siwis-low (twice as fast),
#          fr_FR-gilles-low, fr_FR-mls-medium, fr_FR-mls_1840-low.
#
#  A voice = TWO files (.onnx and .onnx.json). While the .json is missing,
#  the service treats the voice as absent, on purpose: a half-downloaded
#  voice must never be offered.
# =====================================================================
set -euo pipefail

DEST="${DEST:-/opt/elpis-voice}"
VOICES_DIR="$DEST/voices"
BASE="https://huggingface.co/rhasspy/piper-voices/resolve/main/fr/fr_FR"

declare -A PATHS=(
    [fr_FR-siwis-medium]="siwis/medium"
    [fr_FR-siwis-low]="siwis/low"
    [fr_FR-upmc-medium]="upmc/medium"
    [fr_FR-tom-medium]="tom/medium"
    [fr_FR-gilles-low]="gilles/low"
    [fr_FR-mls-medium]="mls/medium"
    [fr_FR-mls_1840-low]="mls_1840/low"
)

mkdir -p "$VOICES_DIR"
VOICES=("$@")
[ ${#VOICES[@]} -eq 0 ] && VOICES=("fr_FR-siwis-medium")

for name in "${VOICES[@]}"; do
    subpath="${PATHS[$name]:-}"
    if [ -z "$subpath" ]; then
        echo "Unknown voice: $name" >&2
        echo "Known: ${!PATHS[*]}" >&2
        exit 2
    fi
    if [ -s "$VOICES_DIR/$name.onnx" ] && [ -s "$VOICES_DIR/$name.onnx.json" ]; then
        echo "Already present: $name"
        continue
    fi
    echo "--- $name ---"
    # The .json is moved into place last: it is what makes the voice visible.
    curl -fL --progress-bar -o "$VOICES_DIR/$name.onnx.part"      "$BASE/$subpath/$name.onnx"
    curl -fL --progress-bar -o "$VOICES_DIR/$name.onnx.json.part" "$BASE/$subpath/$name.onnx.json"
    mv "$VOICES_DIR/$name.onnx.part"      "$VOICES_DIR/$name.onnx"
    mv "$VOICES_DIR/$name.onnx.json.part" "$VOICES_DIR/$name.onnx.json"
done

if id -u elpis >/dev/null 2>&1; then chown -R elpis:elpis "$VOICES_DIR" || echo "[warn] chown of the voices failed: check the permissions." >&2; fi
echo
echo "Voices in $VOICES_DIR:"
ls -1 "$VOICES_DIR"/*.onnx 2>/dev/null | xargs -r -n1 basename
